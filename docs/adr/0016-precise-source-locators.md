# ADR 0016: Precise source locators

- Status: Accepted
- Date: 2026-12-16

## Context

Source anchors were full-width bands whose height was the segment's share of
the page text. On two-column pages that places a right-column paragraph in the
middle of the page: selecting it highlights the wrong column's counterpart, and
when the translation leads, the original scrolls to a place where the paragraph
is not. PDF.js extraction already knew every text item's position and discarded
it after reconstructing the reading order.

## Decision

- Native extraction returns the reading-order text together with one box per
  rendered line, in the same order (`extractPageLayout`).
- After segmentation, each segment is matched to those lines by its sequence of
  letters and digits. Segmentation only changes spacing, hyphenation, and line
  joins, so that sequence survives. A segment boundary inside a line keeps the
  proportional share of the line's width.
- The match is persisted as an optional `sourceLocator` on the source segment in
  `segments.json`. A locator holds the page and one box per line, in reading
  order, as fractions of the page box (origin at the top-left corner, four
  decimals). The native layer drops a locator that is not on the segment's page
  or leaves the page, instead of rejecting the processed document.
- The reader draws one anchor per line box. Selection and projected
  counterparts therefore follow the real lines, including across columns.
- Pages without any locator (OCR pages and documents processed before this ADR)
  keep the previous reading bands. On pages with locators, a segment without
  one (for example a synthetic figure notice) sits where the previous segment
  ends.
- Synchronized scrolling uses two positions per segment:
  - **as follower**, the original moves to the exact line that corresponds to
    the translation's reading position. When the next paragraph starts at the
    top of the next column, the original scrolls up to it;
  - **as leader**, the original finds the exact line at its focus line and
    converts it into the monotonic reading coordinate. On a multi-column page
    the focus line crosses one line per column: the column under the pointer
    is the one being read; without a pointer, the column read before. A line
    shared by two segments is split the same way. Line weights are the same
    in both directions, so changing which panel leads moves neither panel.
    The translation never moves against the direction in which the original
    is scrolled.
- Experimental resegmentation shares a parent's line boxes among its sentence
  units by their character share.
- Page frames take every page's real size before rendering, a finished render
  re-applies the current leader instead of making the original lead, and pages
  far from the viewport release their canvas and text layer.

## Consequences

- Selection, projection, and translation-led scrolling are line-accurate on
  native pages, including multi-column layouts.
- "Never moves backward" in the synchronization pass criteria refers to reading
  order. On a multi-column page the original may scroll up when the
  translation crosses into the next column.
- When the original leads on a multi-column page, the pointer selects the
  column; with the keyboard alone, Jano stays in the column read before. On
  F22 the leading original reaches the right segment on 791 of 791 lines with
  the pointer on the line and on 760 without it; the misses are first lines
  shared with the previous segment, which switch one line late.
- Already processed documents keep approximate anchors until their translation
  is regenerated. OCR pages stay approximate until OCR word boxes are mapped.
- Matching assumes that segmentation never reorders or rewrites letters and
  digits. A segment that cannot be matched simply has no locator.
