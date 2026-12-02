"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  isHeicFilename,
  isHeicMimeType,
  toJpgName,
} from "@/modules/heic-to-jpg/domain/heic-file";
import en from "@/modules/heic-to-jpg/presentation/i18n/en.json";
import es from "@/modules/heic-to-jpg/presentation/i18n/es.json";
import { downloadBlob } from "@/shared/lib/download";
import { createZipBlob } from "@/shared/lib/zip";
import { notifyError } from "@/shared/lib/notify";
import { CameraDownloadButton } from "@/shared/presentation/components/camera-download-button";
import { ImageCompareWorkbench } from "@/shared/presentation/components/image-compare-workbench";
import { ToolDropSurface } from "@/shared/presentation/components/tool-drop-surface";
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
type FileIssue = {
  name: string;
  count?: number;
  reason:
    | "unsupported"
    | "file-count"
    | "input-size"
    | "batch-input-size"
    | "batch-output-size"
    | "conversion"
    | "multiple-images"
    | "output-size";
};
type ConversionResult =
  | { kind: "success"; blob: Blob }
  | { kind: "multiple-images"; count: number }
  | { kind: "failed" };
type ConversionRun = { cancelled: boolean; showCancelledNotice: boolean };
type Progress = { completed: number; total: number; currentName: string };

const MAX_BATCH_FILES = 10;
const MAX_INPUT_FILE_BYTES = 20 * 1024 * 1024;
const MAX_BATCH_INPUT_BYTES = 48 * 1024 * 1024;
const MAX_OUTPUT_FILE_BYTES = 24 * 1024 * 1024;
const MAX_BATCH_OUTPUT_BYTES = 40 * 1024 * 1024;

function isHeicFile(file: File): boolean {
  return isHeicMimeType(file.type) || isHeicFilename(file.name);
}

export function HeicToJpgTool({ language }: Props) {
  const text = useMemo(() => (language === "es" ? es : en), [language]);
  const sharedText = sharedMessages[language];
  const [files, setFiles] = useState<File[]>([]);
  const [quality, setQuality] = useState(0.85);
  const [error, setError] = useState("");
  const [selectionIssues, setSelectionIssues] = useState<FileIssue[]>([]);
  const [conversionIssues, setConversionIssues] = useState<FileIssue[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [isCancelRequested, setIsCancelRequested] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [runNotice, setRunNotice] = useState("");
  const [downloadUrl, setDownloadUrl] = useState("");
  const [convertedBlob, setConvertedBlob] = useState<Blob | null>(null);
  const [originalPreviewUrl, setOriginalPreviewUrl] = useState("");
  const runRef = useRef<ConversionRun | null>(null);
  const mountedRef = useRef(true);
  const qualityPercent = Math.round(quality * 100);

  useEffect(() => {
    return () => {
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    };
  }, [downloadUrl]);

  useEffect(() => {
    return () => {
      if (originalPreviewUrl) URL.revokeObjectURL(originalPreviewUrl);
    };
  }, [originalPreviewUrl]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (runRef.current) runRef.current.cancelled = true;
      runRef.current = null;
    };
  }, []);

  const isCurrentRun = (run: ConversionRun) =>
    mountedRef.current && runRef.current === run && !run.cancelled;

  const cancelRun = (showNotice = true) => {
    const run = runRef.current;
    if (!run || run.cancelled) return;
    run.cancelled = true;
    run.showCancelledNotice = showNotice;
    setIsCancelRequested(true);
    setRunNotice(showNotice ? text.cancelling : "");
  };

  const updateQuality = (value: number) => {
    cancelRun(false);
    setDownloadUrl("");
    setConvertedBlob(null);
    setConversionIssues([]);
    setQuality(value);
  };

  const finishRun = (run: ConversionRun) => {
    if (!mountedRef.current || runRef.current !== run) return;
    runRef.current = null;
    setIsBusy(false);
    setIsCancelRequested(false);
    setProgress(null);
    if (run.cancelled && run.showCancelledNotice) setRunNotice(text.cancelled);
  };

  const startRun = (total: number): ConversionRun | null => {
    if (!mountedRef.current || runRef.current) return null;
    const run = { cancelled: false, showCancelledNotice: false };
    runRef.current = run;
    setIsBusy(true);
    setIsCancelRequested(false);
    setProgress({ completed: 0, total, currentName: "" });
    setRunNotice("");
    setError("");
    setConversionIssues([]);
    setDownloadUrl("");
    setConvertedBlob(null);
    return run;
  };

  const convertToJpgBlob = async (
    file: File,
    requestedQuality: number,
  ): Promise<ConversionResult> => {
    try {
      const { default: heic2any } = await import("heic2any");
      const converted = await heic2any({
        blob: file,
        toType: "image/jpeg",
        quality: requestedQuality,
        multiple: true,
      });

      if (converted instanceof Blob) {
        return { kind: "success", blob: converted };
      }

      if (Array.isArray(converted)) {
        if (converted.length > 1) {
          return { kind: "multiple-images", count: converted.length };
        }
        if (converted[0] instanceof Blob) {
          return { kind: "success", blob: converted[0] };
        }
      }

      return { kind: "failed" };
    } catch {
      return { kind: "failed" };
    }
  };

  const onConvert = async () => {
    if (files.length === 0) return;
    const file = files[0];
    if (file.size > MAX_INPUT_FILE_BYTES) {
      setConversionIssues([{ name: file.name, reason: "input-size" }]);
      return;
    }
    const run = startRun(1);
    if (!run) return;
    setProgress({ completed: 0, total: 1, currentName: file.name });
    try {
      const blob = await convertToJpgBlob(file, quality);
      if (!isCurrentRun(run)) return;
      if (blob.kind === "failed") {
        setConversionIssues([{ name: file.name, reason: "conversion" }]);
      } else if (blob.kind === "multiple-images") {
        setConversionIssues([
          { name: file.name, reason: "multiple-images", count: blob.count },
        ]);
      } else if (blob.blob.size > MAX_OUTPUT_FILE_BYTES) {
        setConversionIssues([{ name: file.name, reason: "output-size" }]);
      } else {
        setConvertedBlob(blob.blob);
        setDownloadUrl(URL.createObjectURL(blob.blob));
      }
    } catch {
      if (isCurrentRun(run)) {
        setConversionIssues([{ name: file.name, reason: "conversion" }]);
      }
    } finally {
      finishRun(run);
    }
  };

  const onConvertBatch = async () => {
    if (files.length <= 1) return;
    const sourceFiles = files;
    if (sourceFiles.length > MAX_BATCH_FILES) {
      setConversionIssues(
        sourceFiles.slice(MAX_BATCH_FILES).map((file) => ({
          name: file.name,
          reason: "file-count" as const,
        })),
      );
      return;
    }
    const sourceBytes = sourceFiles.reduce(
      (total, file) => total + file.size,
      0,
    );
    if (
      sourceFiles.some((file) => file.size > MAX_INPUT_FILE_BYTES) ||
      sourceBytes > MAX_BATCH_INPUT_BYTES
    ) {
      const sizeIssues: FileIssue[] = [
        ...sourceFiles
          .filter((file) => file.size > MAX_INPUT_FILE_BYTES)
          .map((file) => ({ name: file.name, reason: "input-size" as const })),
        ...(sourceBytes > MAX_BATCH_INPUT_BYTES
          ? [
              {
                name: text.batchArchiveName,
                reason: "batch-input-size" as const,
              },
            ]
          : []),
      ];
      setConversionIssues(sizeIssues);
      return;
    }
    const run = startRun(sourceFiles.length);
    if (!run) return;

    const converted: { name: string; blob: Blob }[] = [];
    const usedNames = new Set<string>();
    const issues: FileIssue[] = [];
    let convertedBytes = 0;
    try {
      for (const [index, file] of sourceFiles.entries()) {
        if (!isCurrentRun(run)) return;
        setProgress({
          completed: index,
          total: sourceFiles.length,
          currentName: file.name,
        });
        const blob = await convertToJpgBlob(file, quality);
        if (!isCurrentRun(run)) return;
        if (blob.kind === "failed") {
          issues.push({ name: file.name, reason: "conversion" });
        } else if (blob.kind === "multiple-images") {
          issues.push({
            name: file.name,
            reason: "multiple-images",
            count: blob.count,
          });
        } else if (blob.blob.size > MAX_OUTPUT_FILE_BYTES) {
          issues.push({ name: file.name, reason: "output-size" });
        } else if (convertedBytes + blob.blob.size > MAX_BATCH_OUTPUT_BYTES) {
          issues.push({ name: file.name, reason: "batch-output-size" });
          for (const remaining of sourceFiles.slice(index + 1)) {
            issues.push({ name: remaining.name, reason: "batch-output-size" });
          }
          break;
        } else {
          convertedBytes += blob.blob.size;
          const baseName = toJpgName(file.name);
          let name = baseName;
          let suffix = 2;
          while (usedNames.has(name.toLowerCase())) {
            name = baseName.replace(/\.jpg$/i, `-${suffix}.jpg`);
            suffix += 1;
          }
          usedNames.add(name.toLowerCase());
          converted.push({ name, blob: blob.blob });
        }
        setProgress({
          completed: index + 1,
          total: sourceFiles.length,
          currentName: file.name,
        });
      }
      if (!isCurrentRun(run)) return;
      if (converted.length === 0) {
        setConversionIssues(
          issues.length
            ? issues
            : [{ name: sourceFiles[0].name, reason: "conversion" }],
        );
        return;
      }

      const zipBlob = await createZipBlob(converted);
      if (!isCurrentRun(run)) return;
      if (zipBlob.size > MAX_BATCH_OUTPUT_BYTES) {
        setConversionIssues([
          ...issues,
          { name: text.batchArchiveName, reason: "batch-output-size" },
        ]);
        return;
      }
      downloadBlob(zipBlob, "heic-to-jpg.zip");
      setConversionIssues(issues);
      if (issues.length > 0) {
        notifyError(
          text.partialResult
            .replace("{success}", String(converted.length))
            .replace("{total}", String(sourceFiles.length)),
        );
      }
    } catch {
      if (isCurrentRun(run)) {
        setConversionIssues([
          ...issues,
          { name: text.batchArchiveName, reason: "conversion" },
        ]);
      }
    } finally {
      finishRun(run);
    }
  };

  const onDropFiles = (nextFiles: File[]) => {
    cancelRun();
    const issues: FileIssue[] = [];
    const heicFiles = nextFiles.filter((file) => {
      if (isHeicFile(file)) return true;
      if (issues.length < MAX_BATCH_FILES) {
        issues.push({ name: file.name, reason: "unsupported" });
      }
      return false;
    });
    if (heicFiles.length > MAX_BATCH_FILES) {
      issues.push({ name: text.batchArchiveName, reason: "file-count" });
    }
    const valid: File[] = [];
    let totalBytes = 0;
    for (const file of heicFiles.slice(0, MAX_BATCH_FILES)) {
      if (file.size > MAX_INPUT_FILE_BYTES) {
        issues.push({ name: file.name, reason: "input-size" });
      } else if (totalBytes + file.size > MAX_BATCH_INPUT_BYTES) {
        issues.push({ name: file.name, reason: "batch-input-size" });
      } else {
        totalBytes += file.size;
        valid.push(file);
      }
    }
    setSelectionIssues(issues);
    setConversionIssues([]);
    setError("");
    setDownloadUrl("");
    setConvertedBlob(null);
    if (valid.length === 0) {
      setFiles([]);
      setOriginalPreviewUrl("");
      if (issues.length === 0) setError(text.unsupported);
      return;
    }
    setOriginalPreviewUrl(URL.createObjectURL(valid[0]));
    setFiles(valid);
  };

  const clear = () => {
    const runWasActive = Boolean(runRef.current);
    cancelRun();
    setFiles([]);
    setDownloadUrl("");
    setOriginalPreviewUrl("");
    setError("");
    setSelectionIssues([]);
    setConversionIssues([]);
    setQuality(0.85);
    if (!runWasActive) {
      setProgress(null);
      setRunNotice("");
    }
  };

  const issueMessage = (issue: FileIssue) => {
    switch (issue.reason) {
      case "unsupported":
        return text.unsupported;
      case "file-count":
        return text.tooManyFiles.replace("{limit}", String(MAX_BATCH_FILES));
      case "input-size":
        return text.inputFileTooLarge.replace(
          "{limit}",
          String(MAX_INPUT_FILE_BYTES / (1024 * 1024)),
        );
      case "batch-input-size":
        return text.batchInputTooLarge.replace(
          "{limit}",
          String(MAX_BATCH_INPUT_BYTES / (1024 * 1024)),
        );
      case "batch-output-size":
        return text.batchOutputTooLarge.replace(
          "{limit}",
          String(MAX_BATCH_OUTPUT_BYTES / (1024 * 1024)),
        );
      case "output-size":
        return text.outputFileTooLarge.replace(
          "{limit}",
          String(MAX_OUTPUT_FILE_BYTES / (1024 * 1024)),
        );
      case "multiple-images":
        return text.multipleImages.replace("{count}", String(issue.count ?? 2));
      default:
        return text.conversionFailed;
    }
  };

  return (
    <ToolSection title={text.title}>
      <ToolDropSurface
        dropHint={text.dropHint}
        label={text.inputLabel}
        onSelectFiles={onDropFiles}
      >
        <p className="rounded-md bg-secondary p-3 text-sm text-foreground/75">
          {text.conversionNotice}
        </p>
        <ToolFileDrop
          accept=".heic,.heif,image/heic,image/heif"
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
            onChange={updateQuality}
          />
        </ToolField>

        <ToolActions
          actions={[
            {
              label: isBusy ? text.cancelConversion : text.convertBatch,
              onClick: () => {
                if (isBusy) cancelRun();
                else void onConvertBatch();
              },
              disabled: (files.length <= 1 && !isBusy) || isCancelRequested,
            },
            {
              label: sharedText.buttons.clear,
              onClick: clear,
              disabled:
                files.length === 0 &&
                !downloadUrl &&
                !error &&
                !isBusy &&
                selectionIssues.length === 0,
            },
          ]}
        />

        {isBusy && progress ? (
          <p aria-live="polite" className="text-sm" role="status">
            {runNotice ||
              text.progress
                .replace("{completed}", String(progress.completed))
                .replace("{total}", String(progress.total))
                .replace("{name}", progress.currentName)}
          </p>
        ) : runNotice ? (
          <p aria-live="polite" className="text-sm" role="status">
            {runNotice}
          </p>
        ) : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {[...selectionIssues, ...conversionIssues].length > 0 ? (
          <ul className="space-y-1 text-sm text-destructive" role="alert">
            {[...selectionIssues, ...conversionIssues].map((issue, index) => (
              <li key={`${issue.name}-${issue.reason}-${index}`}>
                <span className="font-medium">{issue.name}:</span>{" "}
                {issueMessage(issue)}
              </li>
            ))}
          </ul>
        ) : null}

        {files.length > 0 || downloadUrl ? (
          <ImageCompareWorkbench
            compareLabel={text.compareSlider}
            emptyText={text.cameraActionHint}
            originalLabel={text.originalPreview}
            originalUrl={originalPreviewUrl}
            resetViewLabel={text.resetView}
            resultLabel={text.convertedPreview}
            resultUrl={downloadUrl || undefined}
            zoomLabel={text.zoom}
          />
        ) : null}

        {files.length > 0 ? (
          <div className="flex min-h-36 flex-wrap items-start gap-5 pb-3">
            <CameraDownloadButton
              convertLabel={text.cameraActionTitle}
              downloadLabel={text.downloadResult}
              imageAlt={text.convertedPreview}
              imageUrl={downloadUrl}
              busy={isBusy}
              onConvert={() => {
                void onConvert();
              }}
              onDownload={() => {
                const name = toJpgName(files[0]?.name ?? "image");
                if (convertedBlob) downloadBlob(convertedBlob, name);
              }}
              resultKey={downloadUrl}
            />
            <div className="max-w-56 space-y-1 pt-2">
              <p className="text-sm font-semibold">{text.cameraActionTitle}</p>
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
