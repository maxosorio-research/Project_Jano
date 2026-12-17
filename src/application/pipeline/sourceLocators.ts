import type { NormalizedRect, SourceSegment } from "../../domain/processing";
import type { PdfTextLine } from "../ports/PdfDocumentAdapter";
import type { ExtractedPage } from "./textPipeline";

// Short texts such as "Table 1" repeat on a page; only accept them close to
// where the previous segment ended.
const SHORT_TEXT_LENGTH = 12;
const SHORT_TEXT_WINDOW = 400;
const PRECISION = 10_000;

type PageTextIndex = {
  lines: PdfTextLine[];
  lineStarts: number[];
  stream: string;
  cursor: number;
};

/**
 * Places each segment on its page by matching its letters and digits against
 * the extracted lines in reading order. Segmentation only changes spacing,
 * hyphenation and line joins, so that sequence survives intact. Segments that
 * cannot be matched (OCR pages, synthetic markers) keep no locator and the
 * reader falls back to an approximate position.
 */
export function attachSourceLocators(
  segments: SourceSegment[],
  pages: ExtractedPage[],
): SourceSegment[] {
  const indexes = new Map<number, PageTextIndex>();
  for (const page of pages) {
    if (page.lines?.length) indexes.set(page.page, indexLines(page.lines));
  }
  return segments.map((segment) => {
    const index = indexes.get(segment.page);
    const rects = index ? locate(index, segment.text) : [];
    return rects.length
      ? { ...segment, sourceLocator: { page: segment.page, rects } }
      : segment;
  });
}

function compact(text: string): string {
  return text.replace(/[^\p{L}\p{N}]+/gu, "");
}

function indexLines(lines: PdfTextLine[]): PageTextIndex {
  const lineStarts: number[] = [];
  let stream = "";
  for (const line of lines) {
    lineStarts.push(stream.length);
    stream += compact(line.text);
  }
  return { lines, lineStarts, stream, cursor: 0 };
}

function locate(index: PageTextIndex, text: string): NormalizedRect[] {
  const needle = compact(text);
  if (!needle) return [];
  const start = index.stream.indexOf(needle, index.cursor);
  if (start < 0) return [];
  if (
    needle.length < SHORT_TEXT_LENGTH &&
    start - index.cursor > SHORT_TEXT_WINDOW
  ) {
    return [];
  }
  const end = start + needle.length;
  index.cursor = end;
  return rectsBetween(index, start, end);
}

function rectsBetween(
  index: PageTextIndex,
  start: number,
  end: number,
): NormalizedRect[] {
  const rects: NormalizedRect[] = [];
  index.lines.forEach((line, lineIndex) => {
    const lineStart = index.lineStarts[lineIndex];
    const lineEnd = index.lineStarts[lineIndex + 1] ?? index.stream.length;
    const length = lineEnd - lineStart;
    if (!length || lineEnd <= start || lineStart >= end) return;
    // A segment boundary inside a line keeps the matching share of its width.
    const from = (Math.max(start, lineStart) - lineStart) / length;
    const to = (Math.min(end, lineEnd) - lineStart) / length;
    rects.push(
      rounded({
        x: line.rect.x + line.rect.width * from,
        y: line.rect.y,
        width: line.rect.width * (to - from),
        height: line.rect.height,
      }),
    );
  });
  return rects;
}

function rounded(rect: NormalizedRect): NormalizedRect {
  const round = (value: number) => Math.round(value * PRECISION) / PRECISION;
  return {
    x: round(rect.x),
    y: round(rect.y),
    width: round(rect.width),
    height: round(rect.height),
  };
}
