import type {
  NormalizedRect,
  SourceLocator,
  SourceSegment,
} from "../../domain/processing";

const MIN_BAND_HEIGHT = 0.005;
const MIN_BAND_WEIGHT = 40;

export type SegmentAnchor = {
  segmentId: string;
  rects: NormalizedRect[];
};

export type ReadingBand = {
  start: number;
  end: number;
};

/** A line's vertical span and, for real lines, its horizontal extent. */
export type PageSpan = ReadingBand & {
  left?: number;
  right?: number;
};

type LocatedSegment = SourceSegment & { sourceLocator: SourceLocator };

/**
 * Estimated vertical span of every segment on one page: the page height is
 * shared in reading order by text length. Bands never move backwards along
 * the reading order, so scrolling the original stays monotonic when it leads
 * even on pages with several columns.
 */
export function readingBands(
  segments: SourceSegment[],
): Map<string, ReadingBand> {
  const weights = segments.map((segment) =>
    Math.max(MIN_BAND_WEIGHT, segment.text.length),
  );
  const total = weights.reduce((sum, value) => sum + value, 0);
  const bands = new Map<string, ReadingBand>();
  let cursor = 0;
  segments.forEach((segment, index) => {
    const start = cursor / total;
    cursor += weights[index];
    bands.set(segment.segmentId, {
      start,
      end: Math.max(start + MIN_BAND_HEIGHT, cursor / total),
    });
  });
  return bands;
}

/**
 * Boxes that stand for each segment on its page. When the page has extracted
 * line boxes they are used as they are; pages without them (OCR pages or
 * documents processed earlier) fall back to full-width reading bands.
 */
export function pageAnchors(segments: SourceSegment[]): SegmentAnchor[] {
  const located = segments.filter(hasSourceLocator);
  if (located.length) {
    return located.map((segment) => ({
      segmentId: segment.segmentId,
      rects: segment.sourceLocator.rects,
    }));
  }
  const bands = readingBands(segments);
  return segments.map((segment) => {
    const band = bands.get(segment.segmentId) ?? { start: 0, end: 0 };
    return {
      segmentId: segment.segmentId,
      rects: [{ x: 0, y: band.start, width: 1, height: band.end - band.start }],
    };
  });
}

/**
 * Exact vertical spans of every segment on a page with line boxes, or null
 * when the page has none. A segment without boxes (a synthetic marker) sits
 * where the previous one ends, so a follower never jumps to an estimate in
 * the middle of exact lines.
 */
export function pagePieces(
  segments: SourceSegment[],
): Map<string, PageSpan[]> | null {
  const firstLocated = segments.find(hasSourceLocator);
  if (!firstLocated) return null;
  const pieces = new Map<string, PageSpan[]>();
  let previousEnd = firstLocated.sourceLocator.rects[0].y;
  for (const segment of segments) {
    if (hasSourceLocator(segment)) {
      const spans = segment.sourceLocator.rects.map((rect) => ({
        start: rect.y,
        end: rect.y + rect.height,
        left: rect.x,
        right: rect.x + rect.width,
      }));
      pieces.set(segment.segmentId, spans);
      previousEnd = spans[spans.length - 1].end;
    } else {
      pieces.set(segment.segmentId, [{ start: previousEnd, end: previousEnd }]);
    }
  }
  return pieces;
}

export function hasSourceLocator(
  segment: SourceSegment,
): segment is LocatedSegment {
  return Boolean(segment.sourceLocator?.rects.length);
}

/**
 * The part of a locator that covers the fraction [from, to) of its text,
 * assuming text is spread evenly along the line boxes.
 */
export function sliceSourceLocator(
  locator: SourceLocator,
  from: number,
  to: number,
): SourceLocator {
  const total = locator.rects.reduce((sum, rect) => sum + rect.width, 0);
  const start = Math.max(0, from) * total;
  const end = Math.min(1, to) * total;
  const rects: NormalizedRect[] = [];
  let cursor = 0;
  for (const rect of locator.rects) {
    const rectStart = cursor;
    cursor += rect.width;
    if (rect.width <= 0 || cursor <= start || rectStart >= end) continue;
    const left = Math.max(start, rectStart) - rectStart;
    const right = Math.min(end, cursor) - rectStart;
    rects.push({
      x: rect.x + left,
      y: rect.y,
      width: right - left,
      height: rect.height,
    });
  }
  return rects.length ? { page: locator.page, rects } : locator;
}
