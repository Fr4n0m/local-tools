"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  canAddPdfImageOutput,
  clampScale,
  getPagePixelCount,
  isPdfFile,
  MAX_PAGE_PIXELS,
  MAX_PDF_FILE_BYTES,
  MAX_PDF_PAGES,
  MAX_TOTAL_PIXELS,
  parsePageSelection,
  toPageImageName,
} from "@/modules/pdf-to-images/domain/pdf-file";
import en from "@/modules/pdf-to-images/presentation/i18n/en.json";
import es from "@/modules/pdf-to-images/presentation/i18n/es.json";
import { downloadBlob } from "@/shared/lib/download";
import { createZipBlob } from "@/shared/lib/zip";
import { ToolActions } from "@/shared/presentation/components/tool-actions";
import {
  ToolField,
  ToolFileDrop,
  ToolInput,
  ToolSection,
  ToolSlider,
} from "@/shared/presentation/components/tool-form";
import type { Language } from "@/shared/presentation/i18n";
import { sharedMessages } from "@/shared/presentation/i18n";

type Props = { language: Language };

type ConvertedPage = { name: string; blob: Blob };

export function PdfToImagesTool({ language }: Props) {
  const text = useMemo(() => (language === "es" ? es : en), [language]);
  const sharedText = sharedMessages[language];
  const [file, setFile] = useState<File | null>(null);
  const [scale, setScale] = useState(1.5);
  const [pageSelection, setPageSelection] = useState("");
  const [error, setError] = useState("");
  const [convertedPages, setConvertedPages] = useState<ConvertedPage[]>([]);
  const [isConverting, setIsConverting] = useState(false);
  const [progress, setProgress] = useState("");
  const runIdRef = useRef(0);
  const activeLoadingTaskRef = useRef<{
    destroy: () => Promise<void>;
  } | null>(null);
  const activeRenderTaskRef = useRef<{ cancel: () => void } | null>(null);

  const cancelConversion = useCallback(() => {
    runIdRef.current += 1;
    try {
      activeRenderTaskRef.current?.cancel();
    } catch {
      // PDF.js may finish between invalidation and cancellation.
    }
    activeRenderTaskRef.current = null;
    const loadingTask = activeLoadingTaskRef.current;
    activeLoadingTaskRef.current = null;
    if (loadingTask) void loadingTask.destroy().catch(() => undefined);
  }, []);

  const invalidateConversion = () => {
    cancelConversion();
    setIsConverting(false);
    setProgress("");
    setConvertedPages([]);
    setError("");
  };

  useEffect(() => cancelConversion, [cancelConversion]);

  const convert = async () => {
    if (!file) return;
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const sourceFile = file;
    if (sourceFile.size > MAX_PDF_FILE_BYTES) {
      setError(text.fileTooLarge);
      return;
    }
    setIsConverting(true);
    setError("");
    setProgress("");
    setConvertedPages([]);

    let destroyLoadingTask: (() => Promise<void>) | null = null;
    let currentPageNumber = 0;
    try {
      const pdfjs = await import("pdfjs-dist");
      if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
      }
      const buffer = await sourceFile.arrayBuffer();
      if (runId !== runIdRef.current) return;
      const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
      let isLoadingTaskDestroyed = false;
      destroyLoadingTask = () => {
        if (isLoadingTaskDestroyed) return Promise.resolve();
        isLoadingTaskDestroyed = true;
        return loadingTask.destroy();
      };
      activeLoadingTaskRef.current = { destroy: destroyLoadingTask };
      const pdf = await loadingTask.promise;
      if (runId !== runIdRef.current) return;
      if (pdf.numPages > MAX_PDF_PAGES) {
        setError(text.tooManyPages);
        return;
      }

      const selectedPages = parsePageSelection(pageSelection, pdf.numPages);
      if (!selectedPages) {
        setError(
          text.invalidPageSelection.replace("{total}", String(pdf.numPages)),
        );
        return;
      }

      const targetScale = clampScale(scale);
      const pages: ConvertedPage[] = [];
      let totalPixels = 0;
      let totalOutputBytes = 0;
      for (const [index, pageNum] of selectedPages.entries()) {
        currentPageNumber = pageNum;
        if (runId !== runIdRef.current) return;
        setProgress(
          text.convertingProgress
            .replace("{current}", String(index + 1))
            .replace("{total}", String(selectedPages.length)),
        );

        const page = await pdf.getPage(pageNum);
        let canvas: HTMLCanvasElement | null = null;
        try {
          if (runId !== runIdRef.current) return;
          const viewport = page.getViewport({ scale: targetScale });
          const width = Math.ceil(viewport.width);
          const height = Math.ceil(viewport.height);
          const pixels = getPagePixelCount(width, height);
          if (pixels === null || pixels > MAX_PAGE_PIXELS) {
            throw new Error("page-too-large");
          }
          if (totalPixels + pixels > MAX_TOTAL_PIXELS) {
            throw new Error("total-too-large");
          }

          canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");
          if (!context) throw new Error("canvas-unavailable");

          const renderTask = page.render({
            canvas,
            canvasContext: context,
            viewport,
          });
          activeRenderTaskRef.current = renderTask;
          try {
            await renderTask.promise;
          } finally {
            if (activeRenderTaskRef.current === renderTask) {
              activeRenderTaskRef.current = null;
            }
          }
          if (runId !== runIdRef.current) return;
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas?.toBlob((value) => resolve(value), "image/png"),
          );
          if (runId !== runIdRef.current) return;
          if (!blob) throw new Error("png-encoding-failed");
          if (!canAddPdfImageOutput(totalOutputBytes, blob.size)) {
            throw new Error("output-too-large");
          }

          pages.push({ name: toPageImageName(sourceFile.name, pageNum), blob });
          totalPixels += pixels;
          totalOutputBytes += blob.size;
        } finally {
          try {
            page.cleanup();
          } finally {
            if (canvas) {
              canvas.width = 0;
              canvas.height = 0;
            }
          }
        }
      }

      if (runId !== runIdRef.current) return;
      setConvertedPages(pages);
      if (pages.length === 0) {
        setError(text.unsupported);
      }
    } catch (cause) {
      if (runId !== runIdRef.current) return;
      const reason = cause instanceof Error ? cause.message : "";
      if (reason === "page-too-large") {
        setError(
          text.pageTooLarge.replace("{page}", String(currentPageNumber)),
        );
      } else if (reason === "total-too-large") {
        setError(text.totalTooLarge);
      } else if (reason === "output-too-large") {
        setError(text.outputTooLarge);
      } else if (currentPageNumber > 0) {
        setError(text.pageFailed.replace("{page}", String(currentPageNumber)));
      } else {
        setError(text.unsupported);
      }
      setConvertedPages([]);
    } finally {
      if (destroyLoadingTask) {
        await destroyLoadingTask().catch(() => undefined);
      }
      if (activeLoadingTaskRef.current?.destroy === destroyLoadingTask) {
        activeLoadingTaskRef.current = null;
      }
      if (runId === runIdRef.current) {
        setIsConverting(false);
        setProgress("");
      }
    }
  };

  const downloadZip = async () => {
    if (convertedPages.length === 0) return;
    const zipBlob = await createZipBlob(convertedPages);
    downloadBlob(zipBlob, "pdf-images.zip");
  };

  return (
    <ToolSection title={text.title}>
      <ToolFileDrop
        accept="application/pdf,.pdf"
        currentFileText={file ? file.name : null}
        dropHint={text.dropHint}
        inputAriaLabel={text.inputLabel}
        label={text.inputLabel}
        onSelectFiles={(files) => {
          cancelConversion();
          const selected = files[0];
          setIsConverting(false);
          if (!selected || !isPdfFile(selected)) {
            setError(text.unsupported);
            setFile(null);
            setConvertedPages([]);
            return;
          }
          if (selected.size > MAX_PDF_FILE_BYTES) {
            setError(text.fileTooLarge);
            setFile(null);
            setConvertedPages([]);
            return;
          }
          setError("");
          setFile(selected);
          setConvertedPages([]);
        }}
      />

      <ToolField label={text.scale}>
        <ToolSlider
          displayValue={`${Math.round(scale * 100)}%`}
          max={3}
          min={1}
          step={0.25}
          value={scale}
          onChange={(value) => {
            invalidateConversion();
            setScale(value);
          }}
        />
      </ToolField>

      <ToolField label={text.pages}>
        <ToolInput
          aria-label={text.pages}
          placeholder={text.pagesPlaceholder}
          value={pageSelection}
          onChange={(event) => {
            invalidateConversion();
            setPageSelection(event.target.value.slice(0, 500));
          }}
        />
        <p className="mt-1 text-xs text-muted-foreground">{text.pagesHint}</p>
      </ToolField>

      <ToolActions
        actions={[
          {
            label: isConverting ? "..." : text.convert,
            onClick: () => {
              void convert();
            },
            disabled: !file || isConverting,
          },
          {
            label: text.downloadZip,
            onClick: () => {
              void downloadZip();
            },
            disabled: convertedPages.length === 0 || isConverting,
          },
          {
            label: sharedText.buttons.clear,
            onClick: () => {
              cancelConversion();
              setFile(null);
              setError("");
              setProgress("");
              setConvertedPages([]);
              setScale(1.5);
              setPageSelection("");
              setIsConverting(false);
            },
            disabled: !file && convertedPages.length === 0,
          },
        ]}
      />

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {progress ? (
        <p className="text-sm text-muted-foreground" role="status">
          {progress}
        </p>
      ) : null}

      {convertedPages.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {text.converted.replace("{count}", String(convertedPages.length))}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{text.empty}</p>
      )}
    </ToolSection>
  );
}
