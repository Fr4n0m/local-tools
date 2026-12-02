"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  clampQuality,
  clampScale,
  compressedPdfName,
  getPdfPagePixelCount,
  isPdfFile,
  MAX_COMPRESSED_PDF_BYTES,
  MAX_EMBEDDED_JPEG_BYTES,
  MAX_PAGE_PIXELS,
  MAX_PDF_FILE_BYTES,
  MAX_PDF_PAGES,
  MAX_TOTAL_PIXELS,
} from "@/modules/pdf-compressor/domain/pdf-compressor";
import en from "@/modules/pdf-compressor/presentation/i18n/en.json";
import es from "@/modules/pdf-compressor/presentation/i18n/es.json";
import { downloadBlob } from "@/shared/lib/download";
import { notifyError } from "@/shared/lib/notify";
import { ToolActions } from "@/shared/presentation/components/tool-actions";
import {
  ToolField,
  ToolFileDrop,
  ToolSection,
  ToolSlider,
} from "@/shared/presentation/components/tool-form";
import type { Language } from "@/shared/presentation/i18n";
import { sharedMessages } from "@/shared/presentation/i18n";

type Props = { language: Language };
type LoadingTaskRef = { destroy: () => Promise<void> };

export function PdfCompressorTool({ language }: Props) {
  const text = useMemo(() => (language === "es" ? es : en), [language]);
  const shared = sharedMessages[language];
  const [file, setFile] = useState<File | null>(null);
  const [scale, setScale] = useState(0.75);
  const [quality, setQuality] = useState(0.7);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Blob | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const cancelingTextRef = useRef(text.canceling);
  const runIdRef = useRef(0);
  const busyRef = useRef(false);
  const busyRunIdRef = useRef<number | null>(null);
  const cancelledRunIdRef = useRef<number | null>(null);
  const activeLoadingTaskRef = useRef<LoadingTaskRef | null>(null);
  const activeRenderTaskRef = useRef<{ cancel: () => void } | null>(null);

  useEffect(() => {
    cancelingTextRef.current = text.canceling;
  }, [text.canceling]);

  const cancelCompression = useCallback((showFeedback = false) => {
    const activeRunId = busyRunIdRef.current;
    runIdRef.current += 1;
    if (activeRunId !== null) {
      cancelledRunIdRef.current = showFeedback ? activeRunId : null;
      if (showFeedback) setProgress(cancelingTextRef.current);
    }
    try {
      activeRenderTaskRef.current?.cancel();
    } catch {
      // PDF.js may finish between checking the active task and cancelling it.
    }
    activeRenderTaskRef.current = null;
    const loadingTask = activeLoadingTaskRef.current;
    activeLoadingTaskRef.current = null;
    if (loadingTask) void loadingTask.destroy().catch(() => undefined);
  }, []);

  const updateExportSetting = (update: () => void) => {
    cancelCompression();
    setResult(null);
    setError("");
    setProgress("");
    update();
  };

  useEffect(() => cancelCompression, [cancelCompression]);

  const compress = async () => {
    if (!file || busyRef.current) return;
    const sourceFile = file;
    if (sourceFile.size > MAX_PDF_FILE_BYTES) {
      setError(text.fileTooLarge);
      return;
    }

    busyRef.current = true;
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    busyRunIdRef.current = runId;
    cancelledRunIdRef.current = null;
    setIsRunning(true);
    setProgress("");
    setError("");
    setResult(null);

    let destroyLoadingTask: (() => Promise<void>) | null = null;
    try {
      const pdfjs = await import("pdfjs-dist");
      const { PDFDocument } = await import("pdf-lib");
      if (runId !== runIdRef.current) return;

      if (!pdfjs.GlobalWorkerOptions.workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
      }

      const srcBuffer = await sourceFile.arrayBuffer();
      if (runId !== runIdRef.current) return;
      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(srcBuffer),
      });
      let destroyPromise: Promise<void> | null = null;
      destroyLoadingTask = () => {
        if (!destroyPromise) destroyPromise = loadingTask.destroy();
        return destroyPromise;
      };
      activeLoadingTaskRef.current = { destroy: destroyLoadingTask };
      const srcPdf = await loadingTask.promise;
      if (runId !== runIdRef.current) return;
      if (srcPdf.numPages > MAX_PDF_PAGES) throw new Error("too-many-pages");

      const outPdf = await PDFDocument.create();
      const safeScale = clampScale(scale);
      const safeQuality = clampQuality(quality);
      let totalPixels = 0;
      let totalJpegBytes = 0;

      for (let pageNumber = 1; pageNumber <= srcPdf.numPages; pageNumber += 1) {
        if (runId !== runIdRef.current) return;
        setProgress(
          text.compressingProgress
            .replace("{current}", String(pageNumber))
            .replace("{total}", String(srcPdf.numPages)),
        );
        const page = await srcPdf.getPage(pageNumber);
        let canvas: HTMLCanvasElement | null = null;
        try {
          if (runId !== runIdRef.current) return;
          const viewport = page.getViewport({ scale: safeScale });
          const width = Math.ceil(viewport.width);
          const height = Math.ceil(viewport.height);
          const pixels = getPdfPagePixelCount(width, height);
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

          const jpeg = await new Promise<Blob | null>((resolve) =>
            canvas?.toBlob((blob) => resolve(blob), "image/jpeg", safeQuality),
          );
          if (runId !== runIdRef.current) return;
          if (!jpeg) throw new Error("jpeg-encoding-failed");
          const jpegBytes = new Uint8Array(await jpeg.arrayBuffer());
          if (runId !== runIdRef.current) return;
          if (totalJpegBytes + jpegBytes.byteLength > MAX_EMBEDDED_JPEG_BYTES) {
            throw new Error("output-too-large");
          }
          const image = await outPdf.embedJpg(jpegBytes);
          if (runId !== runIdRef.current) return;
          const outPage = outPdf.addPage([image.width, image.height]);
          outPage.drawImage(image, {
            x: 0,
            y: 0,
            width: image.width,
            height: image.height,
          });
          totalPixels += pixels;
          totalJpegBytes += jpegBytes.byteLength;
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
      const bytes = await outPdf.save();
      if (runId !== runIdRef.current) return;
      if (bytes.byteLength > MAX_COMPRESSED_PDF_BYTES) {
        throw new Error("output-too-large");
      }
      setResult(new Blob([bytes as BlobPart], { type: "application/pdf" }));
    } catch (cause) {
      if (runId !== runIdRef.current) return;
      const reason = cause instanceof Error ? cause.message : "";
      const message =
        reason === "too-many-pages"
          ? text.tooManyPages
          : reason === "page-too-large"
            ? text.pageTooLarge
            : reason === "total-too-large"
              ? text.totalTooLarge
              : reason === "output-too-large"
                ? text.outputTooLarge
                : text.invalid;
      setError(message);
      notifyError(message);
    } finally {
      if (destroyLoadingTask) await destroyLoadingTask().catch(() => undefined);
      if (activeLoadingTaskRef.current?.destroy === destroyLoadingTask) {
        activeLoadingTaskRef.current = null;
      }
      if (busyRunIdRef.current === runId) {
        busyRunIdRef.current = null;
        busyRef.current = false;
        setIsRunning(false);
        setProgress(cancelledRunIdRef.current === runId ? text.cancelled : "");
        cancelledRunIdRef.current = null;
      }
    }
  };

  return (
    <ToolSection title={text.title}>
      <ToolFileDrop
        accept="application/pdf,.pdf"
        currentFileText={file ? file.name : null}
        dropHint={text.dropHint}
        inputAriaLabel={text.input}
        label={text.input}
        onSelectFiles={(files) => {
          cancelCompression();
          if (!busyRef.current) setProgress("");
          const selected = files[0];
          if (!selected || !isPdfFile(selected)) {
            setFile(null);
            setResult(null);
            setError(text.invalid);
            return;
          }
          if (selected.size > MAX_PDF_FILE_BYTES) {
            setFile(null);
            setResult(null);
            setError(text.fileTooLarge);
            return;
          }
          setFile(selected);
          setResult(null);
          setError("");
        }}
      />

      <p className="rounded-md bg-secondary p-3 text-sm text-foreground/75">
        {text.lossWarning}
      </p>

      <ToolField label={text.scale}>
        <ToolSlider
          displayValue={`${Math.round(scale * 100)}%`}
          max={1}
          min={0.3}
          onChange={(value) => updateExportSetting(() => setScale(value))}
          step={0.05}
          value={scale}
        />
      </ToolField>

      <ToolField label={text.quality}>
        <ToolSlider
          displayValue={`${Math.round(quality * 100)}%`}
          max={0.95}
          min={0.3}
          onChange={(value) => updateExportSetting(() => setQuality(value))}
          step={0.05}
          value={quality}
        />
      </ToolField>

      <ToolActions
        actions={[
          {
            label: isRunning ? text.compressing : text.compress,
            onClick: () => void compress(),
            disabled: !file || isRunning,
          },
          {
            label: text.cancel,
            onClick: () => {
              cancelCompression(true);
            },
            disabled: !isRunning,
          },
          {
            label: text.download,
            onClick: () => {
              if (result && file)
                downloadBlob(result, compressedPdfName(file.name));
            },
            disabled: !result || !file || isRunning,
          },
          {
            label: shared.buttons.clear,
            onClick: () => {
              cancelCompression();
              setFile(null);
              setResult(null);
              setError("");
              setProgress("");
              setScale(0.75);
              setQuality(0.7);
              if (!busyRef.current) setIsRunning(false);
            },
            disabled: !file && !result && !error && !isRunning,
          },
        ]}
      />

      {progress ? (
        <p className="text-sm" role="status">
          {progress}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {result && file ? (
        <p className="text-sm text-muted-foreground" role="status">
          {text.resultSizes
            .replace("{original}", formatBytes(file.size, language))
            .replace("{result}", formatBytes(result.size, language))}{" "}
          {(file.size >= result.size ? text.smallerBy : text.largerBy).replace(
            "{percent}",
            formatPercent(
              Math.abs(file.size - result.size) / Math.max(1, file.size),
              language,
            ),
          )}
        </p>
      ) : null}
    </ToolSection>
  );
}

function formatBytes(bytes: number, language: Language): string {
  const value = bytes / (1024 * 1024);
  return `${new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value)} MiB`;
}

function formatPercent(value: number, language: Language): string {
  return new Intl.NumberFormat(language, {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(value);
}
