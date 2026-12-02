"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import en from "@/modules/image-compressor/presentation/i18n/en.json";
import es from "@/modules/image-compressor/presentation/i18n/es.json";
import { downloadBlob } from "@/shared/lib/download";
import { createZipBlob } from "@/shared/lib/zip";
import { CameraDownloadButton } from "@/shared/presentation/components/camera-download-button";
import { ImageCompareWorkbench } from "@/shared/presentation/components/image-compare-workbench";
import { ToolDropSurface } from "@/shared/presentation/components/tool-drop-surface";
import { ToolActions } from "@/shared/presentation/components/tool-actions";
import {
  ToolField,
  ToolFileDrop,
  ToolSelect,
  ToolSection,
  ToolSlider,
} from "@/shared/presentation/components/tool-form";
import type { Language } from "@/shared/presentation/i18n";
import { sharedMessages } from "@/shared/presentation/i18n";

type Props = { language: Language };
type ResizePreset = "original" | "medium" | "large";
type CompressionResult = { blob: Blob; url: string };
const MAX_BATCH_FILES = 50;
const MAX_IMAGE_PIXELS = 24_000_000;
const MAX_BATCH_TOTAL_PIXELS = 60_000_000;
const MAX_INPUT_FILE_BYTES = 16 * 1024 * 1024;
const MAX_BATCH_INPUT_BYTES = 32 * 1024 * 1024;
// createZipBlob holds the input blobs, their ArrayBuffers, and the finished
// archive while building it. Keep the retained output budget deliberately low.
const MAX_BATCH_OUTPUT_BYTES = 24 * 1024 * 1024;

function compressedFilename(file: File, mimeType: string, batch = false) {
  const extension = mimeType === "image/png" ? "png" : "jpg";
  const dotIndex = file.name.lastIndexOf(".");
  const basename = dotIndex > 0 ? file.name.slice(0, dotIndex) : file.name;
  return batch
    ? `${basename}-compressed.${extension}`
    : `compressed-${basename}.${extension}`;
}

function uniqueFilename(filename: string, usedNames: Set<string>): string {
  const keyFor = (name: string) => name.toLowerCase();
  if (!usedNames.has(keyFor(filename))) {
    usedNames.add(keyFor(filename));
    return filename;
  }

  const dotIndex = filename.lastIndexOf(".");
  const basename = dotIndex > 0 ? filename.slice(0, dotIndex) : filename;
  const extension = dotIndex > 0 ? filename.slice(dotIndex) : "";
  let suffix = 2;
  let candidate = `${basename}-${suffix}${extension}`;
  while (usedNames.has(keyFor(candidate))) {
    suffix += 1;
    candidate = `${basename}-${suffix}${extension}`;
  }
  usedNames.add(keyFor(candidate));
  return candidate;
}

type CompressedImage = { blob: Blob; pixels: number };

export function ImageCompressorTool({ language }: Props) {
  const text = useMemo(() => (language === "es" ? es : en), [language]);
  const sharedText = sharedMessages[language];
  const [files, setFiles] = useState<File[]>([]);
  const [quality, setQuality] = useState(0.8);
  const [resizePreset, setResizePreset] = useState<ResizePreset>("original");
  const [compressedResult, setCompressedResult] =
    useState<CompressionResult | null>(null);
  const [originalPreviewUrl, setOriginalPreviewUrl] = useState("");
  const [compressionError, setCompressionError] = useState("");
  const [isCompressing, setIsCompressing] = useState(false);
  const compressionRun = useRef(0);
  const compressionController = useRef<AbortController | null>(null);
  const compressedBlob = compressedResult?.blob ?? null;
  const downloadUrl = compressedResult?.url ?? "";
  const qualityPercent = Math.round(quality * 100);
  const maxEdge =
    resizePreset === "medium" ? 1280 : resizePreset === "large" ? 1920 : null;

  const invalidateCompression = () => {
    compressionRun.current += 1;
    compressionController.current?.abort();
    compressionController.current = null;
    setIsCompressing(false);
    setCompressedResult(null);
    setCompressionError("");
  };

  useEffect(() => {
    return () => {
      if (compressedResult?.url) URL.revokeObjectURL(compressedResult.url);
    };
  }, [compressedResult]);

  useEffect(() => {
    return () => {
      if (originalPreviewUrl) URL.revokeObjectURL(originalPreviewUrl);
    };
  }, [originalPreviewUrl]);

  useEffect(
    () => () => {
      compressionRun.current += 1;
      compressionController.current?.abort();
      compressionController.current = null;
    },
    [],
  );

  const compressToBlob = async (
    file: File,
    signal: AbortSignal,
    remainingPixelBudget: number,
    maxOutputEdge: number | null,
  ): Promise<CompressedImage> => {
    const sourceUrl = URL.createObjectURL(file);
    const image = new Image();
    let canvas: HTMLCanvasElement | null = null;
    let rejectOnAbort: ((error: Error) => void) | null = null;
    const abortPromise = new Promise<never>((_, reject) => {
      rejectOnAbort = reject;
    });
    const onAbort = () => {
      image.onload = null;
      image.onerror = null;
      image.src = "data:,";
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      rejectOnAbort?.(new Error("compression-cancelled"));
    };
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      if (signal.aborted) throw new Error("compression-cancelled");
      const loadPromise = new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("image-load-error"));
        image.src = sourceUrl;
      });
      await Promise.race([loadPromise, abortPromise]);
      if (signal.aborted) throw new Error("compression-cancelled");

      if (image.naturalWidth === 0 || image.naturalHeight === 0) {
        throw new Error("image-render-error");
      }
      const pixels = image.naturalWidth * image.naturalHeight;
      if (pixels > MAX_IMAGE_PIXELS) {
        throw new Error("image-pixel-limit");
      }
      if (pixels > remainingPixelBudget) {
        throw new Error("batch-pixel-budget");
      }

      const scale =
        maxOutputEdge === null
          ? 1
          : Math.min(
              1,
              maxOutputEdge / Math.max(image.naturalWidth, image.naturalHeight),
            );
      const outputWidth = Math.max(1, Math.round(image.naturalWidth * scale));
      const outputHeight = Math.max(1, Math.round(image.naturalHeight * scale));
      const renderCanvas = document.createElement("canvas");
      canvas = renderCanvas;
      renderCanvas.width = outputWidth;
      renderCanvas.height = outputHeight;
      const context = renderCanvas.getContext("2d");
      if (!context) throw new Error("canvas-context-error");
      context.drawImage(image, 0, 0, outputWidth, outputHeight);

      const requestedType =
        file.type === "image/png" ? "image/png" : "image/jpeg";
      const blob = await Promise.race([
        new Promise<Blob>((resolve, reject) => {
          renderCanvas.toBlob(
            (result) => {
              if (!result) {
                reject(new Error("compression-error"));
                return;
              }
              resolve(result);
            },
            requestedType,
            quality,
          );
        }),
        abortPromise,
      ]);
      if (signal.aborted) throw new Error("compression-cancelled");

      if (blob.type !== "image/png" && blob.type !== "image/jpeg") {
        throw new Error("unsupported-output-type");
      }
      return { blob, pixels };
    } finally {
      signal.removeEventListener("abort", onAbort);
      image.onload = null;
      image.onerror = null;
      image.src = "data:,";
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      URL.revokeObjectURL(sourceUrl);
    }
  };

  const onCompress = async () => {
    if (files.length === 0 || isCompressing || compressionController.current)
      return;
    const sourceFile = files[0];
    if (sourceFile.size > MAX_INPUT_FILE_BYTES) {
      setCompressionError(
        text.inputFileTooLargeError.replace(
          "{limit}",
          String(MAX_INPUT_FILE_BYTES / (1024 * 1024)),
        ),
      );
      return;
    }
    const run = ++compressionRun.current;
    const controller = new AbortController();
    compressionController.current = controller;
    setIsCompressing(true);
    setCompressionError("");
    setCompressedResult(null);
    try {
      const { blob } = await compressToBlob(
        sourceFile,
        controller.signal,
        MAX_IMAGE_PIXELS,
        maxEdge,
      );
      if (blob.size > MAX_BATCH_OUTPUT_BYTES) {
        throw new Error("output-size-limit");
      }
      if (run === compressionRun.current) {
        setCompressedResult({ blob, url: URL.createObjectURL(blob) });
      }
    } catch (error) {
      if (run === compressionRun.current) {
        if (
          !(error instanceof Error && error.message === "compression-cancelled")
        ) {
          setCompressionError(
            error instanceof Error && error.message === "image-pixel-limit"
              ? text.imageTooLargeError
              : error instanceof Error && error.message === "output-size-limit"
                ? text.outputTooLargeError.replace(
                    "{limit}",
                    String(MAX_BATCH_OUTPUT_BYTES / (1024 * 1024)),
                  )
                : text.compressionError,
          );
        }
      }
    } finally {
      if (compressionController.current === controller) {
        compressionController.current = null;
      }
      if (run === compressionRun.current) setIsCompressing(false);
    }
  };

  const onCompressBatch = async () => {
    if (files.length <= 1 || isCompressing || compressionController.current)
      return;
    const sourceFiles = files;
    const run = ++compressionRun.current;
    setIsCompressing(true);
    setCompressionError("");
    if (sourceFiles.length > MAX_BATCH_FILES) {
      setCompressionError(
        text.tooManyFilesError.replace("{limit}", String(MAX_BATCH_FILES)),
      );
      setIsCompressing(false);
      return;
    }
    const totalInputBytes = sourceFiles.reduce(
      (total, file) => total + file.size,
      0,
    );
    const oversizedFile = sourceFiles.some(
      (file) => file.size > MAX_INPUT_FILE_BYTES,
    );
    if (oversizedFile || totalInputBytes > MAX_BATCH_INPUT_BYTES) {
      setCompressionError(
        oversizedFile
          ? text.inputFileTooLargeError.replace(
              "{limit}",
              String(MAX_INPUT_FILE_BYTES / (1024 * 1024)),
            )
          : text.batchInputTooLargeError.replace(
              "{limit}",
              String(MAX_BATCH_INPUT_BYTES / (1024 * 1024)),
            ),
      );
      setIsCompressing(false);
      return;
    }

    const controller = new AbortController();
    compressionController.current = controller;
    const compressed: { name: string; blob: Blob }[] = [];
    const usedNames = new Set<string>();
    let oversizedCount = 0;
    let pixelBudgetSkippedCount = 0;
    let totalPixels = 0;
    let compressedBytes = 0;
    let outputLimitReached = false;
    try {
      for (const file of sourceFiles) {
        if (run !== compressionRun.current) return;
        try {
          const { blob, pixels } = await compressToBlob(
            file,
            controller.signal,
            MAX_BATCH_TOTAL_PIXELS - totalPixels,
            maxEdge,
          );
          totalPixels += pixels;
          if (compressedBytes + blob.size > MAX_BATCH_OUTPUT_BYTES) {
            outputLimitReached = true;
            break;
          }
          compressedBytes += blob.size;
          compressed.push({
            name: uniqueFilename(
              compressedFilename(file, blob.type, true),
              usedNames,
            ),
            blob,
          });
        } catch (error) {
          if (error instanceof Error && error.message === "image-pixel-limit") {
            oversizedCount += 1;
          } else if (
            error instanceof Error &&
            error.message === "batch-pixel-budget"
          ) {
            pixelBudgetSkippedCount += 1;
          } else if (
            error instanceof Error &&
            error.message === "compression-cancelled"
          ) {
            return;
          }
        }
      }
      if (run !== compressionRun.current) return;
      if (compressed.length === 0) {
        setCompressionError(
          outputLimitReached
            ? text.batchOutputTooLargeError.replace(
                "{limit}",
                String(MAX_BATCH_OUTPUT_BYTES / (1024 * 1024)),
              )
            : oversizedCount === sourceFiles.length
              ? text.imageTooLargeError
              : text.compressionError,
        );
        return;
      }

      const zipBlob = await createZipBlob(compressed);
      if (run !== compressionRun.current) return;
      if (zipBlob.size > MAX_BATCH_OUTPUT_BYTES) {
        setCompressionError(
          text.batchOutputTooLargeError.replace(
            "{limit}",
            String(MAX_BATCH_OUTPUT_BYTES / (1024 * 1024)),
          ),
        );
        return;
      }
      downloadBlob(zipBlob, "compressed-images.zip");
      if (outputLimitReached) {
        setCompressionError(
          text.batchOutputLimitReachedError
            .replace("{success}", String(compressed.length))
            .replace("{limit}", String(MAX_BATCH_OUTPUT_BYTES / (1024 * 1024))),
        );
      } else if (pixelBudgetSkippedCount > 0) {
        setCompressionError(
          text.batchPixelLimitReachedError
            .replace("{success}", String(compressed.length))
            .replace("{total}", String(sourceFiles.length))
            .replace("{limit}", String(MAX_BATCH_TOTAL_PIXELS / 1_000_000)),
        );
      } else if (compressed.length !== sourceFiles.length) {
        setCompressionError(
          text.partialCompressionError
            .replace("{success}", String(compressed.length))
            .replace("{total}", String(sourceFiles.length)),
        );
      }
    } catch {
      if (run === compressionRun.current) {
        setCompressionError(text.compressionError);
      }
    } finally {
      if (compressionController.current === controller) {
        compressionController.current = null;
      }
      if (run === compressionRun.current) setIsCompressing(false);
    }
  };

  const onDropFiles = (nextFiles: File[]) => {
    const validFiles = nextFiles.filter((file) =>
      file.type.startsWith("image/"),
    );
    if (validFiles.length === 0) return;

    compressionRun.current += 1;
    compressionController.current?.abort();
    compressionController.current = null;
    setIsCompressing(false);
    setCompressedResult(null);
    setCompressionError("");
    setOriginalPreviewUrl(URL.createObjectURL(validFiles[0]));
    setFiles(validFiles);
  };

  const downloadCompressed = () => {
    if (!compressedBlob || !files[0]) return;
    downloadBlob(
      compressedBlob,
      compressedFilename(files[0], compressedBlob.type),
    );
  };

  return (
    <ToolSection title={text.title}>
      <ToolDropSurface
        dropHint={text.dropHint}
        label={text.inputLabel}
        onSelectFiles={onDropFiles}
      >
        <ToolFileDrop
          accept="image/*"
          currentFileText={
            files.length > 0 ? `${text.currentFile}: ${files[0].name}` : null
          }
          dropHint={text.dropHint}
          extraText={
            files.length > 1
              ? text.selectedCount.replace("{count}", String(files.length))
              : null
          }
          inputAriaLabel={text.inputLabel}
          label={text.inputLabel}
          multiple
          onSelectFiles={onDropFiles}
        />

        <ToolField label={text.qualityLabel}>
          <ToolSlider
            displayValue={`${qualityPercent}%`}
            max={1}
            min={0.1}
            step={0.05}
            value={quality}
            onChange={(value) => {
              invalidateCompression();
              setQuality(value);
            }}
          />
        </ToolField>

        <ToolField label={text.resizeLabel}>
          <ToolSelect
            aria-label={text.resizeLabel}
            options={[
              { value: "original", label: text.resizeOriginal },
              { value: "medium", label: text.resizeMedium },
              { value: "large", label: text.resizeLarge },
            ]}
            value={resizePreset}
            onChange={(value) => {
              invalidateCompression();
              setResizePreset(value as ResizePreset);
            }}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {text.resizeHint}
          </p>
        </ToolField>

        <ToolActions
          actions={[
            {
              label: text.compressBatch,
              onClick: () => {
                void onCompressBatch();
              },
              disabled: files.length <= 1 || isCompressing,
            },
            {
              label: sharedText.buttons.clear,
              onClick: () => {
                compressionRun.current += 1;
                compressionController.current?.abort();
                compressionController.current = null;
                setIsCompressing(false);
                setFiles([]);
                setQuality(0.8);
                setResizePreset("original");
                setCompressedResult(null);
                setOriginalPreviewUrl("");
                setCompressionError("");
              },
              disabled: files.length === 0 && !compressedBlob,
            },
          ]}
        />

        {files.length > 0 || downloadUrl ? (
          <ImageCompareWorkbench
            compareLabel={text.compareSlider}
            emptyText={text.cameraActionHint}
            originalLabel={text.originalPreview}
            originalUrl={originalPreviewUrl}
            resetViewLabel={text.resetView}
            resultLabel={text.compressedPreview}
            resultUrl={downloadUrl || undefined}
            zoomLabel={text.zoom}
          />
        ) : null}

        {compressionError ? (
          <p className="text-sm text-destructive" role="alert">
            {compressionError}
          </p>
        ) : null}

        {files.length > 0 ? (
          <div className="flex min-h-36 flex-wrap items-start gap-5 pb-3">
            <CameraDownloadButton
              convertLabel={text.cameraActionTitle}
              downloadLabel={text.downloadResult}
              imageAlt={text.compressedPreview}
              imageUrl={downloadUrl}
              busy={isCompressing}
              onConvert={() => {
                void onCompress();
              }}
              onDownload={downloadCompressed}
              resultKey={downloadUrl}
            />
            <div className="max-w-56 space-y-1 pt-2">
              <p className="text-sm font-semibold">
                {isCompressing ? text.compressing : text.cameraActionTitle}
              </p>
              <p className="text-xs leading-5 text-foreground/65">
                {downloadUrl ? text.photoDownloadHint : text.cameraActionHint}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm">{text.empty}</p>
        )}
      </ToolDropSurface>
    </ToolSection>
  );
}
