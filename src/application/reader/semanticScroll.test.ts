import { describe, expect, it } from "vitest";
import type { Alignment } from "../../domain/processing";
import {
  followerScrollTop,
  followsLeaderDirection,
  leaderReadingPosition,
  mapSemanticPosition,
  type SegmentBounds,
} from "./semanticScroll";

const alignments: Alignment[] = [
  {
    alignmentId: "a1",
    sourceSegmentIds: ["s1"],
    targetSegmentIds: ["t1"],
    type: "1:1",
    method: "fixture",
  },
  {
    alignmentId: "a2",
    sourceSegmentIds: ["s2"],
    targetSegmentIds: ["t2", "t3"],
    type: "1:n",
    method: "fixture",
  },
];

const source: SegmentBounds[] = [
  { segmentId: "s1", start: 100, end: 200 },
  { segmentId: "s2", start: 300, end: 400 },
];
const translation: SegmentBounds[] = [
  { segmentId: "t1", start: 50, end: 150 },
  { segmentId: "t2", start: 250, end: 350 },
  { segmentId: "t3", start: 350, end: 500 },
];

describe("semantic scroll mapping", () => {
  it("interpolates within 1:n alignment intervals", () => {
    expect(
      mapSemanticPosition(alignments, source, translation, 350, "source"),
    ).toBe(375);
  });

  it("interpolates between reliable alignment intervals", () => {
    expect(
      mapSemanticPosition(alignments, source, translation, 250, "source"),
    ).toBe(200);
  });

  it("maps in the reverse direction", () => {
    expect(
      mapSemanticPosition(alignments, translation, source, 375, "translation"),
    ).toBe(350);
  });

  it("places the mapped content on the reading focus line", () => {
    expect(
      followerScrollTop(500, {
        scrollTop: 0,
        viewportHeight: 400,
        scrollHeight: 1_200,
        segments: [],
      }),
    ).toBe(360);
  });

  describe("on a two-column page with line boxes", () => {
    const pairs: Alignment[] = ["1", "2"].map((index) => ({
      alignmentId: `a${index}`,
      sourceSegmentIds: [`s${index}`],
      targetSegmentIds: [`t${index}`],
      type: "1:1",
      method: "fixture",
    }));
    // s1 closes the left column; s2 opens the right column at the top.
    const columns: SegmentBounds[] = [
      {
        segmentId: "s1",
        start: 0,
        end: 500,
        pieces: [
          { start: 800, end: 820 },
          { start: 820, end: 840 },
        ],
      },
      {
        segmentId: "s2",
        start: 500,
        end: 1_000,
        pieces: [
          { start: 100, end: 120 },
          { start: 120, end: 140 },
        ],
      },
    ];
    const translated: SegmentBounds[] = [
      { segmentId: "t1", start: 0, end: 100 },
      { segmentId: "t2", start: 100, end: 200 },
    ];

    it("follows the exact lines, back up to the next column", () => {
      expect(
        mapSemanticPosition(pairs, translated, columns, 50, "translation"),
      ).toBe(820);
      expect(
        mapSemanticPosition(pairs, translated, columns, 150, "translation"),
      ).toBe(120);
    });

    it("maps the original's reading coordinate onto the translation", () => {
      expect(
        mapSemanticPosition(pairs, columns, translated, 250, "source"),
      ).toBe(50);
      expect(
        mapSemanticPosition(pairs, columns, translated, 750, "source"),
      ).toBe(150);
    });
  });

  describe("when the original leads on a two-column page", () => {
    // Both columns start at the same height; bands follow reading order.
    const page: SegmentBounds[] = [
      {
        segmentId: "left",
        start: 0,
        end: 400,
        pieces: [
          { start: 100, end: 120, left: 0, right: 400 },
          { start: 120, end: 140, left: 0, right: 400 },
        ],
      },
      {
        segmentId: "right",
        start: 400,
        end: 800,
        pieces: [
          { start: 100, end: 120, left: 450, right: 850 },
          { start: 120, end: 140, left: 450, right: 850 },
        ],
      },
    ];
    const translationOfPage: SegmentBounds[] = [
      { segmentId: "t-left", start: 0, end: 100 },
      { segmentId: "t-right", start: 100, end: 200 },
    ];
    const pageAlignments: Alignment[] = [
      {
        alignmentId: "a-left",
        sourceSegmentIds: ["left"],
        targetSegmentIds: ["t-left"],
        type: "1:1",
        method: "fixture",
      },
      {
        alignmentId: "a-right",
        sourceSegmentIds: ["right"],
        targetSegmentIds: ["t-right"],
        type: "1:1",
        method: "fixture",
      },
    ];

    it("reads the exact line in the column under the pointer", () => {
      expect(
        leaderReadingPosition(page, 110, { pointerX: 600, maxGap: 300 }),
      ).toBe(500);
      expect(
        leaderReadingPosition(page, 110, { pointerX: 100, maxGap: 300 }),
      ).toBe(100);
    });

    it("stays in the column being read without a pointer", () => {
      expect(leaderReadingPosition(page, 110, { near: 520, maxGap: 300 })).toBe(
        500,
      );
      expect(leaderReadingPosition(page, 110, { maxGap: 300 })).toBe(100);
    });

    it("splits a line shared by two segments by the pointer or continuity", () => {
      // "a" ends and "b" begins on the line spanning 100–120.
      const shared: SegmentBounds[] = [
        {
          segmentId: "a",
          start: 0,
          end: 300,
          pieces: [
            { start: 80, end: 100, left: 0, right: 400 },
            { start: 100, end: 120, left: 0, right: 200 },
          ],
        },
        {
          segmentId: "b",
          start: 300,
          end: 600,
          pieces: [
            { start: 100, end: 120, left: 200, right: 400 },
            { start: 120, end: 140, left: 0, right: 400 },
          ],
        },
      ];

      expect(
        leaderReadingPosition(shared, 110, { pointerX: 300, maxGap: 300 }),
      ).toBe(375);
      expect(
        leaderReadingPosition(shared, 110, { near: 150, maxGap: 300 }),
      ).toBe(225);
    });

    it("falls back to the estimate far from any line", () => {
      expect(leaderReadingPosition(page, 2_000, { maxGap: 300 })).toBe(2_000);
    });

    it("does not move either panel when the leader changes", () => {
      const translationFocus = 150;
      const originalLine = mapSemanticPosition(
        pageAlignments,
        translationOfPage,
        page,
        translationFocus,
        "translation",
      );
      const readingCoordinate = mapSemanticPosition(
        pageAlignments,
        translationOfPage,
        page,
        translationFocus,
        "translation",
        { followerPieces: false },
      );
      expect(originalLine).toBe(120);

      const leaderPosition = leaderReadingPosition(page, originalLine!, {
        near: readingCoordinate,
        maxGap: 300,
      });
      expect(
        mapSemanticPosition(
          pageAlignments,
          page,
          translationOfPage,
          leaderPosition,
          "source",
        ),
      ).toBe(translationFocus);
    });
  });

  it("never moves the follower against the leader", () => {
    expect(followsLeaderDirection(10, 25)).toBe(true);
    expect(followsLeaderDirection(-10, -3)).toBe(true);
    expect(followsLeaderDirection(0, -5)).toBe(true);
    expect(followsLeaderDirection(10, -30)).toBe(false);
    expect(followsLeaderDirection(-10, 4)).toBe(false);
  });
});
