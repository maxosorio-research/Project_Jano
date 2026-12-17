import { describe, expect, it } from "vitest";
import type { SourceSegment } from "../../domain/processing";
import type { PdfTextLine } from "../ports/PdfDocumentAdapter";
import { attachSourceLocators } from "./sourceLocators";
import type { ExtractedPage } from "./textPipeline";

function line(text: string, x: number, y: number, width = 0.4): PdfTextLine {
  return { text, rect: { x, y, width, height: 0.015 } };
}

function segment(segmentId: string, page: number, text: string): SourceSegment {
  return {
    segmentId,
    page,
    blockType: "paragraph",
    text,
    extractionMethod: "native",
  };
}

function nativePage(page: number, lines: PdfTextLine[]): ExtractedPage {
  return {
    page,
    method: "native",
    text: lines.map((entry) => entry.text).join("\n"),
    lines,
  };
}

describe("source locators", () => {
  it("places segments on both columns and splits a shared line", () => {
    const page = nativePage(1, [
      line("Political institu-", 0.08, 0.1),
      line("tions shape incentives.", 0.08, 0.12),
      line("Parties respond. Voters", 0.08, 0.14),
      line("follow cues from elites", 0.52, 0.1),
      line("in every election.", 0.52, 0.12),
    ]);

    const [first, second] = attachSourceLocators(
      [
        segment(
          "seg_00001",
          1,
          "Political institutions shape incentives. Parties respond.",
        ),
        segment(
          "seg_00002",
          1,
          "Voters follow cues from elites in every election.",
        ),
      ],
      [page],
    );

    expect(first.sourceLocator).toEqual({
      page: 1,
      rects: [
        { x: 0.08, y: 0.1, width: 0.4, height: 0.015 },
        { x: 0.08, y: 0.12, width: 0.4, height: 0.015 },
        { x: 0.08, y: 0.14, width: 0.28, height: 0.015 },
      ],
    });
    expect(second.sourceLocator).toEqual({
      page: 1,
      rects: [
        { x: 0.36, y: 0.14, width: 0.12, height: 0.015 },
        { x: 0.52, y: 0.1, width: 0.4, height: 0.015 },
        { x: 0.52, y: 0.12, width: 0.4, height: 0.015 },
      ],
    });
  });

  it("leaves unmatched and OCR segments without a locator", () => {
    const located = attachSourceLocators(
      [
        segment(
          "seg_00001",
          1,
          "Visual content detected in the original document.",
        ),
        segment("seg_00002", 1, "Parties respond."),
        segment("seg_00003", 2, "Scanned text."),
      ],
      [
        nativePage(1, [line("Parties respond.", 0.1, 0.2)]),
        { page: 2, method: "ocr", text: "Scanned text." },
      ],
    );

    expect(located[0].sourceLocator).toBeUndefined();
    expect(located[1].sourceLocator?.rects).toHaveLength(1);
    expect(located[2].sourceLocator).toBeUndefined();
  });

  it("matches repeated short texts in order but not far ahead", () => {
    const filler = "Long explanatory sentence between both captions. ".repeat(
      10,
    );
    const located = attachSourceLocators(
      [
        segment("seg_00001", 1, "Table 1"),
        segment("seg_00002", 1, "Results by year."),
        segment("seg_00003", 1, "Table 1"),
        segment("seg_00004", 1, "Table 9"),
      ],
      [
        nativePage(1, [
          line("Table 1", 0.1, 0.1),
          line("Results by year.", 0.1, 0.2),
          line("Table 1", 0.1, 0.3),
          line(filler, 0.1, 0.5),
          line("Table 9", 0.1, 0.9),
        ]),
      ],
    );

    expect(
      located.map((entry) => entry.sourceLocator?.rects[0].y ?? null),
    ).toEqual([0.1, 0.2, 0.3, null]);
  });
});
