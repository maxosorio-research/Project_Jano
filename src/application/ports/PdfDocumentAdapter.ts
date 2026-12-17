import type { NormalizedRect } from "../../domain/processing";

export type PdfPageDimensions = {
  width: number;
  height: number;
};

/** One rendered text line and its box on the page. */
export type PdfTextLine = {
  text: string;
  rect: NormalizedRect;
};

/** Page text plus the box of every line, both in the same reading order. */
export type PdfPageTextLayout = {
  text: string;
  lines: PdfTextLine[];
};

export type PdfPageVisualSummary = {
  imageCount: number;
  vectorPathCount: number;
};

export const PDF_FOOTNOTE_BOUNDARY = "[[JANO_FOOTNOTES]]";

export interface PdfPageRenderJob {
  finished: Promise<PdfPageDimensions>;
  cancel(): void;
}

export interface PdfDocumentHandle {
  readonly pageCount: number;
  extractPageText(pageNumber: number): Promise<string>;
  extractPageLayout?(pageNumber: number): Promise<PdfPageTextLayout>;
  /** Unscaled size of every page, in page order. */
  pageDimensions?(): Promise<PdfPageDimensions[]>;
  inspectPageVisuals?(pageNumber: number): Promise<PdfPageVisualSummary>;
  renderPageImage(pageNumber: number, scale: number): Promise<Blob>;
  renderPage(
    pageNumber: number,
    scale: number,
    pageContainer: HTMLElement,
    canvas: HTMLCanvasElement,
    textLayer: HTMLElement,
  ): PdfPageRenderJob;
  destroy(): Promise<void>;
}

export interface PdfDocumentAdapter {
  load(data: Uint8Array): Promise<PdfDocumentHandle>;
}
