import { describe, expect, it } from "vitest";
import { PDF_FOOTNOTE_BOUNDARY } from "../../application/ports/PdfDocumentAdapter";
import {
  reconstructPdfReadingLayout,
  reconstructPdfReadingOrder,
  type PositionedPdfText,
} from "./pdfReadingOrder";

function item(
  text: string,
  x: number,
  y: number,
  width: number,
  height = 10,
  sourceIndex = 0,
): PositionedPdfText {
  return { text, x, y, width, height, sourceIndex };
}

describe("PDF reading order", () => {
  it("orders mixed column and full-width regions geometrically", () => {
    const items = [
      item("Body second line.", 60, 230, 320, 10, 5),
      item("Biography.", 60, 180, 320, 8, 6),
      item("Article title", 60, 560, 125, 15, 0),
      item("Author Name", 60, 525, 75, 10, 2),
      item("Deck first line", 210, 560, 170, 10, 3),
      item("Deck second line.", 210, 544, 170, 10, 4),
      item("Deck final line.", 210, 525, 170, 10, 7),
      item("Body first line", 60, 243, 320, 10, 1),
    ];

    expect(reconstructPdfReadingOrder(items, { width: 450, height: 650 })).toBe(
      [
        "Article title",
        "",
        "Author Name",
        "",
        "Deck first line\nDeck second line.\nDeck final line.",
        "",
        "Body first line\nBody second line.",
        "",
        "Biography.",
      ].join("\n"),
    );
  });

  it("reads complete columns from left to right", () => {
    const items = [
      item("Right one", 250, 500, 140, 10, 2),
      item("Left two", 60, 480, 140, 10, 1),
      item("Right two", 250, 480, 140, 10, 3),
      item("Left one", 60, 500, 140, 10, 0),
    ];

    expect(reconstructPdfReadingOrder(items, { width: 450, height: 650 })).toBe(
      "Left one\nLeft two\n\nRight one\nRight two",
    );
  });

  it("returns every rendered line with its box in reading order", () => {
    const items = [
      item("Right one", 250, 500, 140, 10, 3),
      item("Left two", 60, 480, 140, 10, 2),
      item("Right two", 250, 480, 140, 10, 4),
      item("Left one", 60, 500, 120, 10, 0),
      item("1", 180, 504, 4, 6, 1),
    ];
    const page = { width: 450, height: 650 };
    const layout = reconstructPdfReadingLayout(items, page);

    expect(layout.text).toBe("Left one 1\nLeft two\n\nRight one\nRight two");
    expect(layout.text).toBe(reconstructPdfReadingOrder(items, page));
    expect(layout.lines.map((line) => line.text)).toEqual([
      "Left one 1",
      "Left two",
      "Right one",
      "Right two",
    ]);
    // The box spans every glyph of the line, including the raised note, and
    // reaches a fifth of the font size below the baseline.
    expect(layout.lines[0].left).toBe(60);
    expect(layout.lines[0].right).toBe(184);
    expect(layout.lines[0].bottom).toBeCloseTo(498);
    expect(layout.lines[0].top).toBeCloseTo(508.8);
    expect(layout.lines[2]).toMatchObject({ left: 250, right: 390 });
  });

  it("joins adjacent typographic fragments without inventing spaces", () => {
    const items = [
      item("E", 60, 250, 18, 28, 0),
      item("n muchos sentidos", 78, 263, 90, 10, 1),
      item("Second line", 60, 250, 90, 10, 2),
      item("Noam Ti", 60, 200, 38, 10, 3),
      item("T", 98, 200, 5, 7, 4),
      item("elman", 103, 200, 25, 7, 5),
    ];

    expect(reconstructPdfReadingOrder(items, { width: 450, height: 650 })).toBe(
      "En muchos sentidos\nSecond line\n\nNoam TiTelman",
    );
  });

  it("keeps an overlapping sidebar out of the main prose flow", () => {
    const items = [
      item("Full-width introduction", 60, 420, 330, 10, 0),
      item("Main narrow line one", 60, 400, 170, 10, 1),
      item("Main narrow line two", 60, 380, 170, 10, 2),
      item("Full-width continuation", 60, 360, 330, 10, 3),
      item("Sidebar line one", 255, 400, 125, 11, 4),
      item("Sidebar line two", 255, 380, 125, 11, 5),
    ];

    expect(reconstructPdfReadingOrder(items, { width: 450, height: 650 })).toBe(
      [
        "Full-width introduction",
        "Main narrow line one",
        "Main narrow line two",
        "Full-width continuation",
        "",
        "Sidebar line one",
        "Sidebar line two",
      ].join("\n"),
    );
  });

  it("separates numbered small text in the lower page area as footnotes", () => {
    const items = [
      item("Body first line", 60, 220, 320, 10, 0),
      item("Body final line.", 60, 205, 320, 10, 1),
      item("1. Author: Cited work, 2020.", 60, 70, 320, 7.5, 2),
      item("Continuation of the note.", 60, 60, 320, 7.5, 3),
    ];

    expect(reconstructPdfReadingOrder(items, { width: 450, height: 650 })).toBe(
      [
        "Body first line\nBody final line.",
        PDF_FOOTNOTE_BOUNDARY,
        "1. Author: Cited work, 2020.\nContinuation of the note.",
      ].join("\n\n"),
    );
  });

  it("recognizes a footnote label split across PDF text items", () => {
    const items = [
      item("Body text.", 60, 220, 320, 10, 0),
      item("2", 60, 70, 6, 7.5, 1),
      item(".", 66, 70, 3, 7.5, 2),
      item("Cited work, 1997.", 72, 70, 180, 7.5, 3),
    ];

    expect(
      reconstructPdfReadingOrder(items, { width: 450, height: 650 }),
    ).toContain(PDF_FOOTNOTE_BOUNDARY);
  });

  it("does not classify an ordinary small footer without a note label", () => {
    const items = [
      item("Body text.", 60, 220, 320, 10, 0),
      item("Journal name", 60, 60, 120, 7.5, 1),
    ];

    expect(
      reconstructPdfReadingOrder(items, { width: 450, height: 650 }),
    ).not.toContain(PDF_FOOTNOTE_BOUNDARY);
  });
});
