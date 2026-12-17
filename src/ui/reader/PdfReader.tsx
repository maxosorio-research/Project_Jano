import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import type {
  PdfDocumentAdapter,
  PdfDocumentHandle,
  PdfPageDimensions,
} from "../../application/ports/PdfDocumentAdapter";
import type { SourceFileGateway } from "../../application/ports/SourceFileGateway";
import type {
  ReaderSurfaceHandle,
  SegmentBounds,
} from "../../application/reader/semanticScroll";
import { selectedOverlappingSegmentIds } from "../../application/reader/selectionProjection";
import {
  locateVisiblePage,
  type SourceViewerLocator,
} from "../../application/reader/locateVisiblePage";
import {
  pageAnchors,
  pagePieces,
  readingBands,
} from "../../application/reader/sourceAnchors";
import type { SourceSegment } from "../../domain/processing";

type PdfSource = {
  rootPath: string;
  relativePath: string;
};

type PdfReaderProps = {
  source: PdfSource;
  fileGateway: SourceFileGateway;
  documentAdapter: PdfDocumentAdapter;
  initialScale?: number;
  locked?: boolean;
  onSelectionChange?(segmentIds: string[]): void;
  projectedSegmentIds?: string[];
  segments?: SourceSegment[];
  onUserIntent?(): void;
  onViewportChange?(): void;
  /** Page geometry changed without the reader scrolling (render or zoom). */
  onLayoutChange?(): void;
  onViewStateChange?(state: PdfReaderViewState): void;
};

export type PdfReaderViewState = {
  pageNumber: number;
  pageCount: number;
  scale: number;
};

export interface PdfReaderHandle extends ReaderSurfaceHandle {
  previousPage(): void;
  nextPage(): void;
  zoomIn(): void;
  zoomOut(): void;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const SCALE_STEP = 0.25;
// US Letter, used only until the real page sizes are known.
const FALLBACK_PAGE_SIZE: PdfPageDimensions = { width: 612, height: 792 };
// Pages further than this from the viewport release their canvas.
const RENDER_MARGIN = "1600px 0px";

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type PdfPageViewProps = {
  document: PdfDocumentHandle;
  pageNumber: number;
  scale: number;
  size: PdfPageDimensions;
  scrollRoot: HTMLElement | null;
  projectedSegmentIds: ReadonlySet<string>;
  segments: SourceSegment[];
  onRendered(): void;
};

function percent(value: number): string {
  return `${value * 100}%`;
}

function PdfPageView({
  document,
  pageNumber,
  scale,
  size,
  scrollRoot,
  projectedSegmentIds,
  segments,
  onRendered,
}: PdfPageViewProps) {
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [shouldRender, setShouldRender] = useState(pageNumber <= 2);
  const [error, setError] = useState<string | null>(null);
  const anchors = useMemo(() => pageAnchors(segments), [segments]);

  useEffect(() => {
    const page = pageRef.current;
    if (!page || !scrollRoot) return;
    // Rendering follows the viewport both ways, so long documents release
    // the canvas and text layer of pages that are far away.
    const observer = new IntersectionObserver(
      (entries) =>
        setShouldRender(entries.some((entry) => entry.isIntersecting)),
      { root: scrollRoot, rootMargin: RENDER_MARGIN },
    );
    observer.observe(page);
    return () => observer.disconnect();
  }, [scrollRoot]);

  useEffect(() => {
    if (
      !shouldRender ||
      !pageRef.current ||
      !canvasRef.current ||
      !textLayerRef.current
    ) {
      return;
    }
    const job = document.renderPage(
      pageNumber,
      scale,
      pageRef.current,
      canvasRef.current,
      textLayerRef.current,
    );
    let active = true;
    void job.finished
      .then(() => {
        if (active) {
          setError(null);
          onRendered();
        }
      })
      .catch((caught) => {
        if (active) {
          setError(messageFrom(caught));
        }
      });
    return () => {
      active = false;
      job.cancel();
    };
  }, [document, onRendered, pageNumber, scale, shouldRender]);

  return (
    <section
      aria-label={`PDF page ${pageNumber}`}
      className="pdf-page-frame"
      data-page-number={pageNumber}
      ref={pageRef}
      style={{
        width: `${size.width * scale}px`,
        height: `${size.height * scale}px`,
      }}
    >
      <div aria-hidden="true" className="pdf-semantic-anchors">
        {anchors.flatMap((anchor) =>
          anchor.rects.map((rect, index) => (
            <span
              className={`pdf-semantic-anchor ${
                projectedSegmentIds.has(anchor.segmentId)
                  ? "projected-counterpart"
                  : ""
              }`}
              data-segment-id={anchor.segmentId}
              key={`${anchor.segmentId}:${index}`}
              style={{
                left: percent(rect.x),
                top: percent(rect.y),
                width: percent(rect.width),
                height: percent(rect.height),
              }}
            />
          )),
        )}
      </div>
      {shouldRender ? (
        <>
          <canvas aria-hidden="true" ref={canvasRef} />
          <div className="textLayer" ref={textLayerRef} />
          {error ? (
            <p className="pdf-page-error">
              Page {pageNumber}: {error}
            </p>
          ) : null}
        </>
      ) : (
        <span className="pdf-page-number">{pageNumber}</span>
      )}
    </section>
  );
}

export const PdfReader = forwardRef<PdfReaderHandle, PdfReaderProps>(
  function PdfReader(
    {
      source,
      fileGateway,
      documentAdapter,
      initialScale = 1,
      locked = false,
      onSelectionChange,
      projectedSegmentIds = [],
      segments = [],
      onUserIntent,
      onViewportChange,
      onLayoutChange,
      onViewStateChange,
    },
    ref,
  ) {
    const [document, setDocument] = useState<PdfDocumentHandle | null>(null);
    const [loadedSizes, setLoadedSizes] = useState<{
      document: PdfDocumentHandle;
      sizes: PdfPageDimensions[];
    } | null>(null);
    const pageSizes =
      loadedSizes?.document === document ? loadedSizes.sizes : null;
    const pendingUpdate = useRef({ viewport: false, layout: false });
    // On a multi-column page the column under the pointer is the one read.
    const pointerX = useRef<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [scale, setScale] = useState(initialScale);
    const [locator, setLocator] = useState<SourceViewerLocator>({
      pageNumber: 1,
      pageOffset: 0,
    });
    const scrollRef = useRef<HTMLDivElement>(null);
    const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
    const frameRequest = useRef<number | null>(null);
    const projectedSegments = useMemo(
      () => new Set(projectedSegmentIds),
      [projectedSegmentIds],
    );
    const segmentsByPage = useMemo(() => {
      const result = new Map<number, SourceSegment[]>();
      for (const segment of segments) {
        const pageSegments = result.get(segment.page) ?? [];
        pageSegments.push(segment);
        result.set(segment.page, pageSegments);
      }
      return result;
    }, [segments]);

    const assignScrollRoot = useCallback((element: HTMLDivElement | null) => {
      scrollRef.current = element;
      setScrollRoot(element);
    }, []);

    const trackPointer = useCallback((event: { clientX: number }) => {
      pointerX.current = event.clientX;
    }, []);
    const handlePointerDown = useCallback(
      (event: ReactPointerEvent) => {
        trackPointer(event);
        onUserIntent?.();
      },
      [onUserIntent, trackPointer],
    );
    const handleWheel = useCallback(
      (event: ReactWheelEvent) => {
        trackPointer(event);
        onUserIntent?.();
      },
      [onUserIntent, trackPointer],
    );

    const updateLocator = useCallback(() => {
      const scrollRoot = scrollRef.current;
      if (!scrollRoot) {
        return;
      }
      const pages = Array.from(
        scrollRoot.querySelectorAll<HTMLElement>(".pdf-page-frame"),
        (element) => ({
          pageNumber: Number(element.dataset.pageNumber),
          top: element.offsetTop,
          height: element.offsetHeight,
        }),
      );
      const next = locateVisiblePage(
        pages,
        scrollRoot.scrollTop,
        scrollRoot.clientHeight,
      );
      if (next) {
        setLocator((current) =>
          current.pageNumber === next.pageNumber &&
          Math.abs(current.pageOffset - next.pageOffset) < 0.01
            ? current
            : next,
        );
      }
    }, []);

    // The latest callbacks are read through refs so that the page render
    // handler stays stable: toggling locks or synchronization must not make
    // every page render again.
    const onViewportChangeRef = useRef(onViewportChange);
    const onLayoutChangeRef = useRef(onLayoutChange);
    useEffect(() => {
      onViewportChangeRef.current = onViewportChange;
      onLayoutChangeRef.current = onLayoutChange;
    });

    // A scroll makes this panel the leader; a finished page render or a zoom
    // only changes geometry and must not take the lead from the translation.
    const scheduleUpdate = useCallback(
      (kind: "viewport" | "layout") => {
        pendingUpdate.current[kind] = true;
        if (frameRequest.current !== null) {
          return;
        }
        frameRequest.current = requestAnimationFrame(() => {
          frameRequest.current = null;
          const { viewport } = pendingUpdate.current;
          pendingUpdate.current = { viewport: false, layout: false };
          updateLocator();
          if (viewport) onViewportChangeRef.current?.();
          else onLayoutChangeRef.current?.();
        });
      },
      [updateLocator],
    );
    const handleScroll = useCallback(
      () => scheduleUpdate("viewport"),
      [scheduleUpdate],
    );
    const handlePageRendered = useCallback(
      () => scheduleUpdate("layout"),
      [scheduleUpdate],
    );

    const reportSelection = useCallback(() => {
      const root = scrollRef.current;
      onSelectionChange?.(
        root ? selectedOverlappingSegmentIds(root, ".pdf-semantic-anchor") : [],
      );
    }, [onSelectionChange]);

    useEffect(() => {
      let active = true;
      let loadedDocument: PdfDocumentHandle | null = null;
      void fileGateway
        .readOriginalPdf(source.rootPath, source.relativePath)
        .then((buffer) => documentAdapter.load(new Uint8Array(buffer)))
        .then((nextDocument) => {
          loadedDocument = nextDocument;
          if (active) {
            setDocument(nextDocument);
          } else {
            void nextDocument.destroy();
          }
        })
        .catch((caught) => {
          if (active) {
            setError(messageFrom(caught));
          }
        });
      return () => {
        active = false;
        if (frameRequest.current !== null) {
          cancelAnimationFrame(frameRequest.current);
        }
        if (loadedDocument) {
          void loadedDocument.destroy();
        }
      };
    }, [documentAdapter, fileGateway, source.relativePath, source.rootPath]);

    useEffect(() => {
      if (!document?.pageDimensions) return;
      let active = true;
      document
        .pageDimensions()
        .then((sizes) => {
          if (active) setLoadedSizes({ document, sizes });
        })
        .catch(() => {
          // Frames keep the fallback size and adopt the real one on render.
        });
      return () => {
        active = false;
      };
    }, [document]);

    // Real page sizes move every page below the first one.
    useEffect(() => {
      if (pageSizes) scheduleUpdate("layout");
    }, [pageSizes, scheduleUpdate]);

    function changeScale(delta: number) {
      setScale((current) =>
        Math.min(MAX_SCALE, Math.max(MIN_SCALE, current + delta)),
      );
    }

    const goToPage = useCallback(
      (pageNumber: number) => {
        if (locked) return;
        const root = scrollRef.current;
        const frame = root?.querySelector<HTMLElement>(
          `.pdf-page-frame[data-page-number="${pageNumber}"]`,
        );
        if (!root || !frame) return;
        onUserIntent?.();
        root.scrollTo({ top: frame.offsetTop, behavior: "smooth" });
      },
      [locked, onUserIntent],
    );

    useImperativeHandle(
      ref,
      () => ({
        snapshot() {
          const root = scrollRef.current;
          if (!root) return null;
          const contentTop = root.getBoundingClientRect().top - root.scrollTop;
          const bounds: SegmentBounds[] = [];
          for (const frame of root.querySelectorAll<HTMLElement>(
            ".pdf-page-frame",
          )) {
            const pageSegments = segmentsByPage.get(
              Number(frame.dataset.pageNumber),
            );
            if (!pageSegments?.length) continue;
            const frameRect = frame.getBoundingClientRect();
            const top = frameRect.top - contentTop;
            const height = frameRect.height;
            const horizontal = (value: number | undefined) =>
              value === undefined
                ? undefined
                : frameRect.left + value * frameRect.width;
            const bands = readingBands(pageSegments);
            const pieces = pagePieces(pageSegments);
            for (const segment of pageSegments) {
              const band = bands.get(segment.segmentId);
              if (!band) continue;
              const start = top + band.start * height;
              const spans = pieces?.get(segment.segmentId);
              bounds.push({
                segmentId: segment.segmentId,
                start,
                end: Math.max(start + 1, top + band.end * height),
                ...(spans
                  ? {
                      pieces: spans.map((span) => ({
                        start: top + span.start * height,
                        end: top + span.end * height,
                        left: horizontal(span.left),
                        right: horizontal(span.right),
                      })),
                    }
                  : {}),
              });
            }
          }
          return {
            scrollTop: root.scrollTop,
            viewportHeight: root.clientHeight,
            scrollHeight: root.scrollHeight,
            segments: bounds,
            ...(pointerX.current === null
              ? {}
              : { pointerX: pointerX.current }),
          };
        },
        scrollTo(scrollTop, behavior = "auto") {
          if (!locked)
            scrollRef.current?.scrollTo({ top: scrollTop, behavior });
        },
        previousPage() {
          goToPage(Math.max(1, locator.pageNumber - 1));
        },
        nextPage() {
          goToPage(Math.min(document?.pageCount ?? 1, locator.pageNumber + 1));
        },
        zoomIn() {
          if (!locked) changeScale(SCALE_STEP);
        },
        zoomOut() {
          if (!locked) changeScale(-SCALE_STEP);
        },
      }),
      [
        document?.pageCount,
        goToPage,
        locator.pageNumber,
        locked,
        segmentsByPage,
      ],
    );

    useEffect(() => {
      if (!document) return;
      onViewStateChange?.({
        pageNumber: locator.pageNumber,
        pageCount: document.pageCount,
        scale,
      });
    }, [document, locator.pageNumber, onViewStateChange, scale]);

    if (error) {
      return (
        <div className="pdf-reader-message" role="alert">
          <strong>Could not open the original PDF.</strong>
          <span>{error}</span>
        </div>
      );
    }

    if (!document) {
      return (
        <div className="pdf-reader-message" role="status">
          <strong>Opening PDF…</strong>
          <span>{source.relativePath}</span>
        </div>
      );
    }

    return (
      <div className="pdf-reader">
        <div
          aria-label={locked ? "Original bloqueado" : "Lectura del original"}
          className={`pdf-scroll-view ${locked ? "reader-scroll-locked" : ""}`}
          onKeyDown={onUserIntent}
          onKeyUp={reportSelection}
          onPointerDown={handlePointerDown}
          onPointerMove={trackPointer}
          onPointerUp={reportSelection}
          onScroll={handleScroll}
          onTouchStart={onUserIntent}
          onWheel={handleWheel}
          ref={assignScrollRoot}
          tabIndex={0}
        >
          <div className="pdf-page-flow">
            {Array.from({ length: document.pageCount }, (_, index) => (
              <PdfPageView
                document={document}
                key={index + 1}
                onRendered={handlePageRendered}
                pageNumber={index + 1}
                projectedSegmentIds={projectedSegments}
                scale={scale}
                segments={segmentsByPage.get(index + 1) ?? []}
                size={pageSizes?.[index] ?? FALLBACK_PAGE_SIZE}
                scrollRoot={scrollRoot}
              />
            ))}
          </div>
        </div>
      </div>
    );
  },
);
