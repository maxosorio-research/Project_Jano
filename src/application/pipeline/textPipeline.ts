import type {
  ProcessingMethod,
  SourceSegment,
  TranslatedSegment,
} from "../../domain/processing";
import {
  PDF_FOOTNOTE_BOUNDARY,
  type PdfPageVisualSummary,
  type PdfTextLine,
} from "../ports/PdfDocumentAdapter";

const MAX_SEGMENT_CHARACTERS = 1_400;
const MAX_BATCH_CHARACTERS = 3_200;
const MAX_BATCH_SEGMENTS = 12;

export type ExtractedPage = {
  page: number;
  text: string;
  method: ProcessingMethod;
  visuals?: PdfPageVisualSummary;
  /** Native text lines with their boxes; absent for OCR pages. */
  lines?: PdfTextLine[];
};

export function hasUsableNativeText(text: string): boolean {
  const compact = text.replace(/\s/g, "");
  if (compact.length < 80) return false;
  const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
  if (words.length < 12) return false;
  const letters = compact.match(/\p{L}/gu)?.length ?? 0;
  const replacementCharacters = text.match(/\uFFFD/g)?.length ?? 0;
  return (
    letters / compact.length >= 0.45 &&
    replacementCharacters / compact.length < 0.02
  );
}

export function normalizePageText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00ad/g, "")
    .replace(/([\p{L}])-\n(?=[\p{Ll}])/gu, "$1")
    .split(/\n\s*\n+/)
    .map((paragraph) =>
      paragraph
        .replace(/\s*\n\s*/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n\n");
}

export function segmentExtractedPages(pages: ExtractedPage[]): SourceSegment[] {
  const segments: SourceSegment[] = [];
  for (const page of pages) {
    const paragraphs = structuredPageBlocks(page.text);
    let hasVisualMarker = false;
    for (const paragraph of paragraphs.flatMap((block) =>
      splitLongParagraph(block.text).map((text) => ({ ...block, text })),
    )) {
      const blockType = paragraph.blockType ?? classifyBlock(paragraph.text);
      hasVisualMarker ||=
        blockType === "figure-marker" || blockType === "table-marker";
      segments.push({
        segmentId: `seg_${String(segments.length + 1).padStart(5, "0")}`,
        page: page.page,
        blockType,
        text: paragraph.text,
        extractionMethod: page.method,
      });
    }
    if (!hasVisualMarker && hasSignificantUncaptionedVisual(page.visuals)) {
      segments.push({
        segmentId: `seg_${String(segments.length + 1).padStart(5, "0")}`,
        page: page.page,
        blockType: "figure-marker",
        text: "Visual content detected in the original document.",
        extractionMethod: page.method,
      });
    }
  }
  return segments;
}

export function batchSegments(segments: SourceSegment[]): SourceSegment[][] {
  const batches: SourceSegment[][] = [];
  let current: SourceSegment[] = [];
  let size = 0;
  for (const segment of segments) {
    if (
      current.length &&
      (current.length >= MAX_BATCH_SEGMENTS ||
        size + segment.text.length > MAX_BATCH_CHARACTERS)
    ) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(segment);
    size += segment.text.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

export function validateTranslations(
  source: SourceSegment[],
  translations: TranslatedSegment[],
): void {
  const expected = new Set(source.map((segment) => segment.segmentId));
  const received = new Set(translations.map((segment) => segment.segmentId));
  if (
    expected.size !== received.size ||
    [...expected].some((segmentId) => !received.has(segmentId)) ||
    translations.some((segment) => !segment.text.trim())
  ) {
    throw new Error(
      "La traducción no conservó todos los segmentos; no se guardó ningún resultado.",
    );
  }
}

export function validateStableTokens(
  source: Array<{ segmentId: string; text: string }>,
  translations: TranslatedSegment[],
): void {
  const translatedById = new Map(
    translations.map((segment) => [segment.segmentId, segment.text]),
  );
  for (const segment of source) {
    const translated = translatedById.get(segment.segmentId) ?? "";
    if (
      !sameTokens(numericTokens(segment.text), numericTokens(translated)) ||
      !sameTokens(referenceTokens(segment.text), referenceTokens(translated))
    ) {
      throw new Error(
        `Ollama no conservó las cifras o referencias de ${segment.segmentId}.`,
      );
    }
  }
}

export function sourceTextArtifact(pages: ExtractedPage[]): string {
  return pages
    .map(
      (page) =>
        `--- Página ${page.page} · ${page.method.toUpperCase()} ---\n\n${normalizePageText(page.text).replaceAll(PDF_FOOTNOTE_BOUNDARY, footnoteMarker())}`,
    )
    .join("\n\n");
}

export function translatedMarkdown(
  source: SourceSegment[],
  translations: TranslatedSegment[],
): string {
  const byId = new Map(
    translations.map((segment) => [segment.segmentId, segment.text.trim()]),
  );
  const markdown: string[] = [];
  let currentPage: number | null = null;
  let inFootnotes = false;
  for (const segment of source) {
    if (segment.page !== currentPage) {
      currentPage = segment.page;
      inFootnotes = false;
      markdown.push(pageMarker(segment.page));
    }
    const text = byId.get(segment.segmentId) ?? "";
    if (segment.blockType === "footnote") {
      if (!inFootnotes) markdown.push(footnoteMarker());
      markdown.push(text);
      inFootnotes = true;
    } else if (segment.blockType === "heading") {
      inFootnotes = false;
      markdown.push(`## ${text}`);
    } else if (segment.blockType === "figure-marker") {
      inFootnotes = false;
      markdown.push(
        `> **Figura o gráfica en el original · página ${segment.page}.**\n>\n> ${text}`,
      );
    } else if (segment.blockType === "table-marker") {
      inFootnotes = false;
      markdown.push(
        `> **Tabla en el original · página ${segment.page}.**\n>\n> ${text}`,
      );
    } else {
      inFootnotes = false;
      markdown.push(text);
    }
  }
  return markdown.join("\n\n");
}

export function pageMarker(page: number): string {
  return `------------[Página N° ${page}]------------`;
}

export function footnoteMarker(): string {
  return "[Notas al pie]:";
}

export function stripReaderMetadata(markdown: string): string {
  return markdown.replace(
    /^\s*<!--\s*seg_\d+\s*·\s*página\s+\d+\s*-->\s*$/gim,
    "",
  );
}

function looksLikeHeading(text: string): boolean {
  const words = text.split(/\s+/);
  return (
    text.length <= 140 &&
    words.length <= 16 &&
    !/[.!?;:]$/.test(text) &&
    !/https?:\/\/|\bdoi\b|@|©|all rights reserved/i.test(text)
  );
}

function classifyBlock(text: string): SourceSegment["blockType"] {
  if (looksLikeFigureCaption(text)) return "figure-marker";
  if (looksLikeTableCaption(text)) return "table-marker";
  if (looksLikeDisplayEquation(text)) return "equation-marker";
  return looksLikeHeading(text) ? "heading" : "paragraph";
}

type StructuredPageBlock = {
  text: string;
  blockType?: SourceSegment["blockType"];
};

function structuredPageBlocks(text: string): StructuredPageBlock[] {
  const blocks = logicalPageBlocks(text);
  const boundaryIndex = blocks.indexOf(PDF_FOOTNOTE_BOUNDARY);
  if (boundaryIndex >= 0) {
    return [
      ...blocks.slice(0, boundaryIndex).map((value) => ({ text: value })),
      ...blocks
        .slice(boundaryIndex + 1)
        .flatMap((value) => splitFootnoteText(value, true).allText)
        .map((value) => ({ text: value, blockType: "footnote" as const })),
    ];
  }

  const last = blocks.at(-1);
  if (!last) return [];
  const fallback = splitFootnoteText(last, false);
  if (!fallback.footnotes.length)
    return blocks.map((value) => ({ text: value }));
  return [
    ...blocks.slice(0, -1).map((value) => ({ text: value })),
    ...(fallback.body ? [{ text: fallback.body }] : []),
    ...fallback.footnotes.map((value) => ({
      text: value,
      blockType: "footnote" as const,
    })),
  ];
}

export function splitFootnoteText(text: string, confirmed = false) {
  const matches = [
    ...text.matchAll(
      /(^|\s)((?:\d{1,3}\s*[.)])|[*†‡])\s+(?=[\p{L}0-9«“"'(])/gu,
    ),
  ];
  if (!matches.length) {
    return {
      body: confirmed ? null : text.trim(),
      footnotes: confirmed && text.trim() ? [text.trim()] : [],
      allText: text.trim() ? [text.trim()] : [],
    };
  }
  const firstIndex = (matches[0].index ?? 0) + matches[0][1].length;
  const candidate = text.slice(firstIndex);
  if (!confirmed && !looksLikeCitation(candidate)) {
    return { body: text.trim(), footnotes: [], allText: [text.trim()] };
  }
  const body = text.slice(0, firstIndex).trim() || null;
  const footnotes = matches.map((match, index) => {
    const start = (match.index ?? 0) + match[1].length;
    const next = matches[index + 1];
    const end = next
      ? (next.index ?? text.length) + next[1].length
      : text.length;
    return text.slice(start, end).trim();
  });
  return {
    body,
    footnotes,
    allText: [...(body ? [body] : []), ...footnotes],
  };
}

function looksLikeCitation(text: string): boolean {
  return /(?:\b(?:18|19|20)\d{2}\b|https?:\/\/|\bdoi\b|["'«»“”].+["'«»“”]|\b(?:press|ediciones|editorial|revista|journal|vol\.|pp?\.|documento|informe|universidad|university)\b)/iu.test(
    text,
  );
}

function logicalPageBlocks(text: string): string[] {
  const prepared = text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00ad/g, "")
    .replace(/([\p{L}])-\n(?=[\p{Ll}])/gu, "$1");
  const blocks: string[] = [];
  let prose: string[] = [];
  let captionIndex: number | null = null;
  const flushProse = () => {
    const value = prose.join(" ").replace(/\s+/g, " ").trim();
    if (value) blocks.push(value);
    prose = [];
  };

  for (const rawLine of prepared.split("\n")) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) {
      flushProse();
      captionIndex = null;
    } else if (line === PDF_FOOTNOTE_BOUNDARY) {
      flushProse();
      blocks.push(PDF_FOOTNOTE_BOUNDARY);
      captionIndex = null;
    } else if (looksLikeFigureCaption(line) || looksLikeTableCaption(line)) {
      flushProse();
      blocks.push(line);
      captionIndex = blocks.length - 1;
    } else if (looksLikeDisplayEquation(line)) {
      flushProse();
      blocks.push(line);
      captionIndex = null;
    } else if (captionIndex !== null) {
      blocks[captionIndex] = `${blocks[captionIndex]} ${line}`;
    } else {
      prose.push(line);
    }
  }
  flushProse();
  return blocks;
}

function looksLikeFigureCaption(text: string): boolean {
  return /^(?:figure|fig\.?|graph|chart|diagram|plot|figura|gr[aá]fic[oa]|graphe|abbildung)\s*(?:\d+|[ivxlcdm]+)?(?:[.:(\s—-]|$)/i.test(
    text,
  );
}

function looksLikeTableCaption(text: string): boolean {
  return /^(?:table|tabla|tableau|tabelle)\s*(?:\d+|[ivxlcdm]+)?(?:[.:(\s—-]|$)/i.test(
    text,
  );
}

function looksLikeDisplayEquation(text: string): boolean {
  if (/^(?:equation|eq\.?|ecuaci[oó]n)\s*\(?\d+/i.test(text)) return true;
  if (/^\$\$[\s\S]+\$\$$|^\\\[[\s\S]+\\\]$/.test(text)) return true;
  if (text.length > 260 || !/[=≤≥≠≈∑∏∫√]/u.test(text)) return false;
  const proseWords = text.match(/\p{L}{3,}/gu) ?? [];
  const mathSignals = text.match(
    /[=≤≥≠≈∑∏∫√∞∂∆∇±×÷]|[\p{L}]\s*[_^]|[₀₁₂₃₄₅₆₇₈₉⁰¹²³⁴⁵⁶⁷⁸⁹]/gu,
  );
  return (mathSignals?.length ?? 0) >= 2 && proseWords.length <= 10;
}

function hasSignificantUncaptionedVisual(
  summary: PdfPageVisualSummary | undefined,
): boolean {
  return Boolean(
    summary && (summary.imageCount >= 2 || summary.vectorPathCount >= 24),
  );
}

function splitLongParagraph(paragraph: string): string[] {
  if (paragraph.length <= MAX_SEGMENT_CHARACTERS) return [paragraph];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentenceSpans(paragraph)) {
    if (
      current.trim() &&
      (current + sentence).trim().length > MAX_SEGMENT_CHARACTERS
    ) {
      chunks.push(current.trim());
      current = "";
    }
    current += sentence;
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

/**
 * Splits only at sentence boundaries and returns spans that reproduce the
 * paragraph exactly when concatenated, so decimals ("0.25"), DOIs, URLs and
 * abbreviations such as "e.g." are never broken or re-spaced.
 */
function sentenceSpans(paragraph: string): string[] {
  if (typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
    return Array.from(segmenter.segment(paragraph), ({ segment }) => segment);
  }
  const spans: string[] = [];
  let start = 0;
  for (const boundary of paragraph.matchAll(
    /[.!?]+["'”’)\]]*\s+(?=[^\s\p{Ll}])/gu,
  )) {
    const end = boundary.index + boundary[0].length;
    spans.push(paragraph.slice(start, end));
    start = end;
  }
  if (start < paragraph.length) spans.push(paragraph.slice(start));
  return spans;
}

function numericTokens(value: string): string[] {
  return value.match(/(?<![\p{L}_])[-+]?\d+(?:[.,]\d+)*(?:\s*%)?/gu) ?? [];
}

function referenceTokens(value: string): string[] {
  return (
    value.match(
      /https?:\/\/[^\s)]+|\bdoi:\s*[^\s]+|\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/gi,
    ) ?? []
  );
}

function sameTokens(first: string[], second: string[]): boolean {
  return (
    first.length === second.length &&
    first.every((value, index) => value === second[index])
  );
}
