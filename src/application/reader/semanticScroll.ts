import type { Alignment } from "../../domain/processing";

export type ReaderSide = "source" | "translation";

export type SegmentPiece = {
  start: number;
  end: number;
};

export type SegmentBounds = {
  segmentId: string;
  /** Monotonic position along the reading order, used when this side leads. */
  start: number;
  end: number;
  /**
   * Exact vertical spans of the segment's lines in reading order, used when
   * this side follows. On multi-column pages they may move back up the page.
   */
  pieces?: SegmentPiece[];
};

export type ReaderSurfaceSnapshot = {
  scrollTop: number;
  viewportHeight: number;
  scrollHeight: number;
  segments: SegmentBounds[];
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
      const pieces = followerBounds.pieces;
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

export function mapSemanticPosition(
  alignments: Alignment[],
  leaderSegments: SegmentBounds[],
  followerSegments: SegmentBounds[],
  leaderPosition: number,
  direction: ReaderSide,
): number | null {
  const intervals = intervalsForDirection(
    alignments,
    leaderSegments,
    followerSegments,
    direction,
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
 * While the original leads, the translation never moves against it. When
 * the translation led just before, the original may show a column that the
 * monotonic estimate places further back; the translation then waits until
 * the estimate catches up instead of jumping backwards.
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
