import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { SourceFileGateway } from "../../application/ports/SourceFileGateway";
import type { ReaderSurfaceHandle } from "../../application/reader/semanticScroll";
import type { BackgroundProcessingJob } from "../../application/pipeline/backgroundDocumentProcessing";
import type { ExperimentalResegmentationReport } from "../../application/reader/experimentalResegmentation";
import type { ReaderDocument } from "../../domain/processing";
import type { DocumentSummary } from "../../domain/project";
import {
  defaultTranslationTypography,
  type TranslationFontFamily,
  type TranslationLineHeight,
  type TranslationTextAlignment,
  type TranslationTypography,
} from "../../domain/settings";
import { JanoIcon } from "../icons/JanoIcon";
import { MarkdownReader } from "./MarkdownReader";

type DocumentTranslationPanelProps = {
  document: DocumentSummary | null;
  fileGateway: SourceFileGateway;
  locked?: boolean;
  onProcess(): void;
  onTypographyChange(typography: TranslationTypography): void;
  onToggleExperimentalResegmentation(): void;
  onSelectionChange?(segmentIds: string[]): void;
  onUserIntent?(): void;
  onViewportChange?(): void;
  processingJob: BackgroundProcessingJob | null;
  projectedSegmentIds?: string[];
  readerDocument?: ReaderDocument | null;
  readerDocumentLoaded?: boolean;
  resegmentationReport?: ExperimentalResegmentationReport | null;
  rootPath: string | null;
  typography: TranslationTypography;
};

export const DocumentTranslationPanel = forwardRef<
  ReaderSurfaceHandle,
  DocumentTranslationPanelProps
>(function DocumentTranslationPanel(
  {
    document,
    fileGateway,
    locked = false,
    onProcess,
    onTypographyChange,
    onToggleExperimentalResegmentation,
    onSelectionChange,
    onUserIntent,
    onViewportChange,
    processingJob,
    projectedSegmentIds,
    readerDocument,
    readerDocumentLoaded = false,
    resegmentationReport = null,
    rootPath,
    typography,
  }: DocumentTranslationPanelProps,
  ref,
) {
  const readerRef = useRef<ReaderSurfaceHandle>(null);
  const processing = processingJob?.phase === "running";
  const progress = processing ? processingJob.progress : null;
  const error = processingJob?.phase === "failed" ? processingJob.error : null;

  useImperativeHandle(
    ref,
    () => ({
      snapshot: () => readerRef.current?.snapshot() ?? null,
      scrollTo: (scrollTop, behavior) =>
        readerRef.current?.scrollTo(scrollTop, behavior),
    }),
    [],
  );

  if (rootPath && document?.translation) {
    if (
      document.translation.mediaType === "text/markdown" ||
      document.translation.mediaType === "text/plain"
    ) {
      if (!readerDocument) {
        return (
          <div className="panel-placeholder">
            <p className="file-path">{document.translation.relativePath}</p>
            <span>
              {readerDocumentLoaded
                ? "Traducción externa o sin representación estructurada. Jano 0.1 solo sincroniza traducciones generadas por su pipeline local."
                : "Cargando traducción estructurada…"}
            </span>
          </div>
        );
      }
      return (
        <div className="translation-result">
          <div className="translation-result-toolbar">
            <span className="translation-result-status">
              {processing
                ? (progress?.message ?? "Preparando procesamiento…")
                : resegmentationReport
                  ? `Prueba temporal · fuente ${resegmentationReport.originalSourceSegmentCount}→${resegmentationReport.sourceSegmentCount} · traducción ${resegmentationReport.originalTargetSegmentCount}→${resegmentationReport.targetSegmentCount} · sin guardar`
                  : "Traducción Jano alineada"}
            </span>
            <div className="translation-result-actions">
              <TranslationTypographyMenu
                onChange={onTypographyChange}
                value={typography}
              />
              <button
                aria-pressed={Boolean(resegmentationReport)}
                className={`secondary-button button-with-icon ${
                  resegmentationReport ? "experimental-button-active" : ""
                }`}
                disabled={processing}
                onClick={onToggleExperimentalResegmentation}
                title={
                  resegmentationReport
                    ? "Volver a los segmentos persistidos"
                    : "Probar unidades de oración en memoria sin modificar archivos"
                }
                type="button"
              >
                <JanoIcon name="segmento" size={16} />
                <span>
                  {resegmentationReport
                    ? "Restaurar segmentos"
                    : "Resegmentar (prueba)"}
                </span>
              </button>
              <button
                className="secondary-button button-with-icon"
                disabled={processing}
                onClick={onProcess}
                type="button"
              >
                {!processing ? <JanoIcon name="regenerar" size={16} /> : null}
                <span>
                  {processing ? "Procesando…" : "Regenerar traducción"}
                </span>
              </button>
            </div>
          </div>
          {processing ? (
            <div
              className="pipeline-progress translation-inline-progress"
              role="status"
            >
              <progress
                max={progress?.total ?? 1}
                value={progress?.current ?? 0}
              />
            </div>
          ) : null}
          {error ? (
            <p className="error-message compact-error" role="alert">
              {error}
            </p>
          ) : null}
          <MarkdownReader
            fileGateway={fileGateway}
            key={`${document.translation.relativePath}:${document.translation.sha256}`}
            locked={locked}
            onSelectionChange={onSelectionChange}
            onUserIntent={onUserIntent}
            onViewportChange={onViewportChange}
            projectedSegmentIds={projectedSegmentIds}
            readerDocument={readerDocument}
            ref={readerRef}
            relativePath={document.translation.relativePath}
            rootPath={rootPath}
            typography={typography}
          />
        </div>
      );
    }
    return (
      <div className="panel-placeholder">
        <p className="file-path">{document.translation.relativePath}</p>
        <span>
          La normalización de traducciones PDF externas se incorporará después.
        </span>
      </div>
    );
  }

  return (
    <div className="translation-empty-state">
      <div>
        <p>
          {document
            ? "Este documento todavía no tiene traducción."
            : rootPath
              ? "Selecciona un documento"
              : "Abre un proyecto"}
        </p>
        {document?.original ? (
          <button
            className="primary-button button-with-icon"
            disabled={processing}
            onClick={onProcess}
          >
            {!processing ? <JanoIcon name="traducir" size={17} /> : null}
            <span>{processing ? "Procesando…" : "Extraer y traducir"}</span>
          </button>
        ) : null}
        {processing ? (
          <div className="pipeline-progress" role="status">
            <span>{progress?.message ?? "Preparando procesamiento…"}</span>
            <progress
              max={progress?.total ?? 1}
              value={progress?.current ?? 0}
            />
          </div>
        ) : null}
        {error ? (
          <p className="error-message compact-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
});

function TranslationTypographyMenu({
  onChange,
  value,
}: {
  onChange(value: TranslationTypography): void;
  value: TranslationTypography;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOnOutsidePointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    globalThis.document.addEventListener("pointerdown", closeOnOutsidePointer);
    globalThis.document.addEventListener("keydown", closeOnEscape);
    return () => {
      globalThis.document.removeEventListener(
        "pointerdown",
        closeOnOutsidePointer,
      );
      globalThis.document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function update(next: Partial<TranslationTypography>) {
    onChange({ ...value, ...next });
  }

  return (
    <div className="translation-typography" ref={rootRef}>
      <button
        aria-controls={menuId}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Ajustes de texto"
        className={`secondary-button typography-trigger ${open ? "active" : ""}`}
        onClick={() => setOpen((current) => !current)}
        title="Ajustar texto de la traducción"
        type="button"
      >
        <JanoIcon name="ajustes" size={16} />
      </button>
      {open ? (
        <div
          aria-label="Ajustes de texto de la traducción"
          className="translation-typography-menu"
          id={menuId}
          role="dialog"
        >
          <div className="translation-typography-header">
            <strong>Ajustes de texto</strong>
            <button
              aria-label="Cerrar ajustes de texto"
              className="typography-close"
              onClick={() => setOpen(false)}
              type="button"
            >
              <JanoIcon name="cerrar" size={14} />
            </button>
          </div>

          <div className="typography-setting">
            <span id={`${menuId}-size`}>Tamaño</span>
            <div
              aria-labelledby={`${menuId}-size`}
              className="typography-size-controls"
              role="group"
            >
              <button
                aria-label="Disminuir tamaño de letra"
                disabled={value.fontSize <= 14}
                onClick={() => update({ fontSize: value.fontSize - 1 })}
                type="button"
              >
                A−
              </button>
              <output aria-live="polite">{value.fontSize} px</output>
              <button
                aria-label="Aumentar tamaño de letra"
                disabled={value.fontSize >= 24}
                onClick={() => update({ fontSize: value.fontSize + 1 })}
                type="button"
              >
                A+
              </button>
            </div>
          </div>

          <label className="typography-setting">
            <span>Fuente</span>
            <select
              onChange={(event) =>
                update({
                  fontFamily: event.target.value as TranslationFontFamily,
                })
              }
              value={value.fontFamily}
            >
              <option value="serif">Serif</option>
              <option value="sans-serif">Sans serif</option>
              <option value="system">Sistema</option>
            </select>
          </label>

          <label className="typography-setting">
            <span>Interlineado</span>
            <select
              onChange={(event) =>
                update({
                  lineHeight: Number(
                    event.target.value,
                  ) as TranslationLineHeight,
                })
              }
              value={value.lineHeight}
            >
              <option value="1.4">Compacto</option>
              <option value="1.62">Cómodo</option>
              <option value="1.8">Amplio</option>
            </select>
          </label>

          <div className="typography-setting">
            <span id={`${menuId}-alignment`}>Alineación</span>
            <div
              aria-labelledby={`${menuId}-alignment`}
              className="typography-alignment-controls"
              role="group"
            >
              {(
                [
                  ["left", "Izquierda"],
                  ["justify", "Justificada"],
                ] as Array<[TranslationTextAlignment, string]>
              ).map(([alignment, label]) => (
                <button
                  aria-pressed={value.textAlign === alignment}
                  className={value.textAlign === alignment ? "active" : ""}
                  key={alignment}
                  onClick={() => update({ textAlign: alignment })}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <button
            className="typography-reset"
            disabled={
              JSON.stringify(value) ===
              JSON.stringify(defaultTranslationTypography)
            }
            onClick={() => onChange(defaultTranslationTypography)}
            type="button"
          >
            Restablecer valores
          </button>
        </div>
      ) : null}
    </div>
  );
}
