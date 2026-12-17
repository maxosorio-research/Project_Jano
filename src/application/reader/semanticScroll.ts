import type { Alignment } from "../../domain/processing";

export type ReaderSide = "source" | "translation";

export type SegmentPiece = {
  start: number;
  end: number;
  /** Horizontal extent, in the same coordinates as a snapshot's pointerX. */
  left?: number;
  right?: number;
};

export type SegmentBounds = {
  segmentId: string;
  /** Monotonic position along the reading order. */
  start: number;
  end: number;
  /**
   * Exact spans of the segment's lines in reading order. A follower moves to
   * them; a leader uses them to find the line at its focus. On multi-column
   * pages they may move back up the page.
   */
  pieces?: SegmentPiece[];
};

export type ReaderSurfaceSnapshot = {
  scrollTop: number;
  viewportHeight: number;
  scrollHeight: number;
  segments: SegmentBounds[];
  /** Last horizontal pointer position over the surface, if known. */
  pointerX?: number;
};

export type LeaderReadingOptions = {
  /** On a multi-column page, the column under the pointer is being read. */
  pointerX?: number | null;
  /** Previous reading coordinate: without a pointer, stay in its column. */
  near?: number | null;
  /** Lines further than this from the focus line are ignored. */
  maxGap: number;
};

type ReadingCandidate = {
  segment: SegmentBounds;
  pieces: SegmentPiece[];
  index: number;
  vertical: number;
};

type ReadingColumn = {
  left: number;
  right: number;
  members: ReadingCandidate[];
};

export interface ReaderSurfaceHandle {
  snapshot(): ReaderSurfaceSnapshot | null;
  scrollTo(scrollTop: number, behavior?: ScrollBehavior): void;
}

type AlignmentInterval = {
  leaderStart: number;
  leaderEnd: number;
  followerStart: number;
  followerEnd: number;
  followerPieces: SegmentPiece[] | null;
};

type GroupBounds = {
  start: number;
  end: number;
  pieces: SegmentPiece[] | null;
};

function groupBounds(
  segmentIds: string[],
  byId: Map<string, SegmentBounds>,
): GroupBounds | null {
  const values = segmentIds
    .map((segmentId) => byId.get(segmentId))
    .filter((value): value is SegmentBounds => Boolean(value));
  if (!values.length) return null;
  const located = values.some((value) => value.pieces?.length);
  return {
    start: Math.min(...values.map((value) => value.start)),
    end: Math.max(...values.map((value) => value.end)),
    pieces: located
      ? values.flatMap((value) =>
          value.pieces?.length
            ? value.pieces
            : [{ start: value.start, end: value.end }],
        )
      : null,
  };
}

function positionAlongPieces(pieces: SegmentPiece[], progress: number): number {
  const weights = pieces.map((piece) => Math.max(1, piece.end - piece.start));
  let remaining = progress * weights.reduce((sum, value) => sum + value, 0);
  for (let index = 0; index < pieces.length; index += 1) {
    if (remaining <= weights[index]) {
      const piece = pieces[index];
      return (
        piece.start + (remaining / weights[index]) * (piece.end - piece.start)
      );
    }
    remaining -= weights[index];
  }
  return pieces[pieces.length - 1].end;
}

function followerPosition(
  interval: AlignmentInterval,
  progress: number,
): number {
  return interval.followerPieces
    ? positionAlongPieces(interval.followerPieces, progress)
    : interval.followerStart +
        progress * (interval.followerEnd - interval.followerStart);
}

function progressWithin(value: number, start: number, end: number): number {
  if (end <= start) return 0.5;
  return Math.min(1, Math.max(0, (value - start) / (end - start)));
}

function intervalsForDirection(
  alignments: Alignment[],
  leader: SegmentBounds[],
  follower: SegmentBounds[],
  direction: ReaderSide,
  useFollowerPieces: boolean,
): AlignmentInterval[] {
  const leaderById = new Map(leader.map((item) => [item.segmentId, item]));
  const followerById = new Map(follower.map((item) => [item.segmentId, item]));
  return alignments
    .map((alignment) => {
      const leaderIds =
        direction === "source"
          ? alignment.sourceSegmentIds
          : alignment.targetSegmentIds;
      const followerIds =
        direction === "source"
          ? alignment.targetSegmentIds
          : alignment.sourceSegmentIds;
      const leaderBounds = groupBounds(leaderIds, leaderById);
      const followerBounds = groupBounds(followerIds, followerById);
      if (!leaderBounds || !followerBounds) return null;
      const pieces = useFollowerPieces ? followerBounds.pieces : null;
      return {
        leaderStart: leaderBounds.start,
        leaderEnd: leaderBounds.end,
        followerStart: pieces ? pieces[0].start : followerBounds.start,
        followerEnd: pieces
          ? pieces[pieces.length - 1].end
          : followerBounds.end,
        followerPieces: pieces,
      };
    })
    .filter((value): value is AlignmentInterval => Boolean(value))
    .sort(
      (left, right) =>
        left.leaderStart - right.leaderStart ||
        left.leaderEnd - right.leaderEnd,
    );
}

function interpolate(
  value: number,
  fromStart: number,
  fromEnd: number,
  toStart: number,
  toEnd: number,
): number {
  if (fromEnd <= fromStart) return (toStart + toEnd) / 2;
  const progress = Math.min(
    1,
    Math.max(0, (value - fromStart) / (fromEnd - fromStart)),
  );
  return toStart + progress * (toEnd - toStart);
}

/**
 * Maps the leader's reading coordinate onto the follower. With
 * `followerPieces: false` the result is the follower's monotonic reading
 * coordinate rather than its exact line position.
 */
export function mapSemanticPosition(
  alignments: Alignment[],
  leaderSegments: SegmentBounds[],
  followerSegments: SegmentBounds[],
  leaderPosition: number,
  direction: ReaderSide,
  { followerPieces = true }: { followerPieces?: boolean } = {},
): number | null {
  const intervals = intervalsForDirection(
    alignments,
    leaderSegments,
    followerSegments,
    direction,
    followerPieces,
  );
  if (!intervals.length) return null;

  const first = intervals[0];
  if (leaderPosition <= first.leaderStart) return first.followerStart;

  for (let index = 0; index < intervals.length; index += 1) {
    const current = intervals[index];
    if (leaderPosition <= current.leaderEnd) {
      return followerPosition(
        current,
        progressWithin(leaderPosition, current.leaderStart, current.leaderEnd),
      );
    }
    const next = intervals[index + 1];
    if (next && leaderPosition < next.leaderStart) {
      return interpolate(
        leaderPosition,
        current.leaderEnd,
        next.leaderStart,
        current.followerEnd,
        next.followerStart,
      );
    }
  }

  return intervals.at(-1)?.followerEnd ?? null;
}

/**
 * Converts the leader's focus line into its monotonic reading coordinate
 * from exact line boxes, so the follower shows the line being read. On a
 * multi-column page the focus line crosses one line per column: the column
 * under the pointer wins, then the column read before, then the earliest.
 * Without line boxes near the focus line, the focus line itself is returned,
 * which is the estimated reading-band position.
 */
export function leaderReadingPosition(
  segments: SegmentBounds[],
  focus: number,
  { pointerX, near, maxGap }: LeaderReadingOptions,
): number {
  const candidates: ReadingCandidate[] = [];
  for (const segment of segments) {
    const pieces = segment.pieces ?? [];
    pieces.forEach((piece, index) => {
      // Zero-height placeholders stand for segments without line boxes.
      if (piece.end - piece.start < 1) return;
      const vertical = Math.max(0, piece.start - focus, focus - piece.end);
      if (vertical <= maxGap) {
        candidates.push({ segment, pieces, index, vertical });
      }
    });
  }
  if (!candidates.length) return focus;

  candidates.sort((left, right) => left.vertical - right.vertical);
  const nearest = candidates[0];
  const nearestPiece = nearest.pieces[nearest.index];
  const tolerance = 1.5 * (nearestPiece.end - nearestPiece.start);
  const columns = groupColumns(
    candidates.filter(
      (candidate) => candidate.vertical <= nearest.vertical + tolerance,
    ),
  );
  const column = choose(
    columns,
    (entry) => entry,
    (entry) => readingCoordinate(entry.members[0], focus),
    pointerX,
    near,
  );
  // A line shared by two segments (one ends, the next begins, or a margin
  // note beside the text) is split by the same preference.
  const onLine = column.members.filter(
    (member) => member.vertical <= column.members[0].vertical + 1,
  );
  const member = choose(
    onLine,
    pieceExtent,
    (entry) => readingCoordinate(entry, focus),
    pointerX,
    near,
  );
  return readingCoordinate(member, focus);
}

function pieceExtent({ pieces, index }: ReadingCandidate): {
  left: number;
  right: number;
} {
  return {
    left: pieces[index].left ?? -Infinity,
    right: pieces[index].right ?? Infinity,
  };
}

/**
 * Columns are the connected horizontal extents of the lines near the focus:
 * overlapping or touching boxes, such as the two halves of a line shared by
 * consecutive segments, belong to the same column.
 */
function groupColumns(candidates: ReadingCandidate[]): ReadingColumn[] {
  const byLeft = [...candidates].sort((first, second) => {
    const a = pieceExtent(first).left;
    const b = pieceExtent(second).left;
    return a === b ? 0 : a < b ? -1 : 1;
  });
  const columns: ReadingColumn[] = [];
  for (const candidate of byLeft) {
    const { left, right } = pieceExtent(candidate);
    const column = columns.at(-1);
    if (column && left <= column.right + 1) {
      column.members.push(candidate);
      column.right = Math.max(column.right, right);
    } else {
      columns.push({ left, right, members: [candidate] });
    }
  }
  for (const column of columns) {
    column.members.sort((first, second) => first.vertical - second.vertical);
  }
  return columns;
}

/**
 * Picks the item under the pointer, else the one closest to the previous
 * reading coordinate, else the earliest in reading order.
 */
function choose<T>(
  items: T[],
  extent: (item: T) => { left: number; right: number },
  coordinate: (item: T) => number,
  pointerX: number | null | undefined,
  near: number | null | undefined,
): T {
  const score =
    pointerX !== null && pointerX !== undefined && Number.isFinite(pointerX)
      ? (item: T) => {
          const { left, right } = extent(item);
          return Math.max(0, left - pointerX, pointerX - right);
        }
      : near !== null && near !== undefined
        ? (item: T) => Math.abs(coordinate(item) - near)
        : coordinate;
  return items.reduce((best, item) =>
    score(item) < score(best) ? item : best,
  );
}

function readingCoordinate(
  { segment, pieces, index }: ReadingCandidate,
  focus: number,
): number {
  // Inverse of positionAlongPieces: the same line weights in both directions
  // keep a change of leader from moving either panel.
  const weights = pieces.map((piece) => Math.max(1, piece.end - piece.start));
  const total = weights.reduce((sum, value) => sum + value, 0);
  const before = weights.slice(0, index).reduce((sum, value) => sum + value, 0);
  const piece = pieces[index];
  const within = progressWithin(focus, piece.start, piece.end);
  const progress = (before + within * weights[index]) / total;
  return segment.start + progress * (segment.end - segment.start);
}

/**
 * While the original leads, the translation never moves against it, so a
 * change of column cannot make the translation oscillate.
 */
export function followsLeaderDirection(
  leaderDelta: number,
  followerDelta: number,
): boolean {
  return (
    leaderDelta === 0 ||
    followerDelta === 0 ||
    Math.sign(leaderDelta) === Math.sign(followerDelta)
  );
}

export function followerScrollTop(
  mappedPosition: number,
  follower: ReaderSurfaceSnapshot,
  focusRatio = 0.35,
): number {
  const desired = mappedPosition - follower.viewportHeight * focusRatio;
  return Math.min(
    Math.max(0, follower.scrollHeight - follower.viewportHeight),
    Math.max(0, desired),
  );
}
