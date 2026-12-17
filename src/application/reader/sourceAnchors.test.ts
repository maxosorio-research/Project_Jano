import { describe, expect, it } from "vitest";
import type { NormalizedRect, SourceSegment } from "../../domain/processing";
import {
  pageAnchors,
  pagePieces,
  readingBands,
  sliceSourceLocator,
} from "./sourceAnchors";

function segment(
  segmentId: string,
  length: number,
  rects?: NormalizedRect[],
): SourceSegment {
  return {
    segmentId,
    page: 1,
    blockType: "paragraph",
    text: "x".repeat(length),
    extractionMethod: "native",
    ...(rects ? { sourceLocator: { page: 1, rects } } : {}),
  };
}

describe("source anchors", () => {
  it("spreads segments over the page in reading order without locators", () => {
    const bands = readingBands([
      segment("a", 100),
      segment("b", 300),
      segment("c", 100),
    ]);

    expect(bands.get("a")).toEqual({ start: 0, end: 0.2 });
    expect(bands.get("b")).toEqual({ start: 0.2, end: 0.8 });
    expect(bands.get("c")).toEqual({ start: 0.8, end: 1 });
    expect(pageAnchors([segment("a", 100), segment("b", 300)])[1]).toEqual({
      segmentId: "b",
      rects: [{ x: 0, y: 0.25, width: 1, height: 0.75 }],
    });
  });

  it("uses line boxes when the page has them and skips unplaced segments", () => {
    const left = { x: 0.08, y: 0.5, width: 0.4, height: 0.015 };
    const right = { x: 0.52, y: 0.1, width: 0.4, height: 0.015 };

    expect(
      pageAnchors([
        segment("a", 100, [left]),
        segment("marker", 40),
        segment("b", 100, [right]),
      ]),
    ).toEqual([
      { segmentId: "a", rects: [left] },
      { segmentId: "b", rects: [right] },
    ]);
  });

  it("gives exact spans and keeps unplaced segments after the previous one", () => {
    const pieces = pagePieces([
      segment("marker", 40),
      segment("a", 100, [
        { x: 0.08, y: 0.8, width: 0.4, height: 0.02 },
        { x: 0.08, y: 0.82, width: 0.4, height: 0.02 },
      ]),
      segment("figure", 40),
      segment("b", 100, [{ x: 0.52, y: 0.1, width: 0.4, height: 0.02 }]),
    ]);

    expect(pieces?.get("marker")).toEqual([{ start: 0.8, end: 0.8 }]);
    expect(pieces?.get("a")?.map((piece) => piece.start)).toEqual([0.8, 0.82]);
    expect(pieces?.get("figure")?.[0].start).toBeCloseTo(0.84);
    expect(pieces?.get("b")?.[0].start).toBe(0.1);
    expect(pagePieces([segment("plain", 100)])).toBeNull();
  });

  it("slices a locator along its lines for sentence units", () => {
    const locator = {
      page: 2,
      rects: [
        { x: 0.1, y: 0.2, width: 0.4, height: 0.02 },
        { x: 0.1, y: 0.22, width: 0.4, height: 0.02 },
      ],
    };

    const first = sliceSourceLocator(locator, 0, 0.75);
    const second = sliceSourceLocator(locator, 0.75, 1);

    expect(first.rects).toHaveLength(2);
    expect(first.rects[1].width).toBeCloseTo(0.2);
    expect(second.rects).toHaveLength(1);
    expect(second.rects[0].x).toBeCloseTo(0.3);
    expect(second.rects[0].width).toBeCloseTo(0.2);
    expect(second.page).toBe(2);
  });
});
