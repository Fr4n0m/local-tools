"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  bestRecorderMimeType,
  clampBitrateKbps,
  compressedVideoName,
  getVideoCaptureStreamFactory,
  isVideoFile,
  MAX_VIDEO_DURATION_SECONDS,
  MAX_VIDEO_FILE_BYTES,
  MAX_VIDEO_OUTPUT_BYTES,
  MAX_VIDEO_RECORDING_MS,
} from "@/modules/video-compressor/domain/video-compressor";
import { VideoOutputBuffer } from "@/modules/video-compressor/domain/video-output-buffer";
import en from "@/modules/video-compressor/presentation/i18n/en.json";
import es from "@/modules/video-compressor/presentation/i18n/es.json";
import { downloadBlob } from "@/shared/lib/download";
import { sanitizeIntInput } from "@/shared/lib/safe-input";
import { ToolActions } from "@/shared/presentation/components/tool-actions";
import {
  ToolInput,
  ToolField,
  ToolFileDrop,
  ToolSection,
} from "@/shared/presentation/components/tool-form";
import type { Language } from "@/shared/presentation/i18n";
import { sharedMessages } from "@/shared/presentation/i18n";

type Props = { language: Language };

type CompressionSession = {
  id: number;
  controller: AbortController;
  video: HTMLVideoElement;
  url: string;
  stream: MediaStream | null;
  recorder: MediaRecorder | null;
  cleaned: boolean;
};

function waitForMetadata(
  video: HTMLVideoElement,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      window.clearTimeout(timeoutId);
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("error", onError);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    };
    const onLoaded = () => finish();
    const onError = () => finish(new Error("decode-failed"));
    const onAbort = () => finish(new Error("cancelled"));
    const timeoutId = window.setTimeout(
      () => finish(new Error("metadata-timeout")),
      15_000,
    );

    video.addEventListener("loadedmetadata", onLoaded, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    else video.load();
  });
}

function recordVideo(
  video: HTMLVideoElement,
  recorder: MediaRecorder,
  fallbackMimeType: string,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const output = new VideoOutputBuffer(MAX_VIDEO_OUTPUT_BYTES);
    let settled = false;
    let timeoutId = 0;

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      recorder.removeEventListener("dataavailable", onData);
      recorder.removeEventListener("stop", onStop);
      recorder.removeEventListener("error", onError);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onVideoError);
      video.removeEventListener("timeupdate", onTimeUpdate);
      signal.removeEventListener("abort", onAbort);
      if (error) {
        output.clear();
        reject(error);
      } else {
        const blob = output.toBlob(recorder.mimeType || fallbackMimeType);
        if (blob) resolve(blob);
        else reject(new Error("empty-output"));
      }
    };

    const stopRecorder = () => {
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // A parallel stop/error can make stop() throw; the promise settles below.
        }
      }
    };
    const onData = (event: BlobEvent) => {
      if (!event.data.size) return;
      if (!output.append(event.data)) {
        finish(new Error("output-too-large"));
        stopRecorder();
        return;
      }
    };
    const onStop = () => {
      if (signal.aborted) finish(new Error("cancelled"));
      else if (output.chunkCount === 0) finish(new Error("empty-output"));
      else finish();
    };
    const onError = () => finish(new Error("recording-failed"));
    const onVideoError = () => {
      finish(new Error("decode-failed"));
      stopRecorder();
    };
    const onEnded = () => stopRecorder();
    const onTimeUpdate = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        onProgress(
          Math.min(100, Math.round((video.currentTime / video.duration) * 100)),
        );
      }
    };
    const onAbort = () => {
      finish(new Error("cancelled"));
      stopRecorder();
    };

    recorder.addEventListener("dataavailable", onData);
    recorder.addEventListener("stop", onStop, { once: true });
    recorder.addEventListener("error", onError, { once: true });
    video.addEventListener("ended", onEnded, { once: true });
    video.addEventListener("error", onVideoError, { once: true });
    video.addEventListener("timeupdate", onTimeUpdate);
    signal.addEventListener("abort", onAbort, { once: true });
    timeoutId = window.setTimeout(() => {
      finish(new Error("recording-timeout"));
      stopRecorder();
    }, MAX_VIDEO_RECORDING_MS);

    try {
      recorder.start(1000);
    } catch {
      finish(new Error("recording-failed"));
    }
  });
}

export function VideoCompressorTool({ language }: Props) {
  const text = useMemo(() => (language === "es" ? es : en), [language]);
  const shared = sharedMessages[language];
  const [file, setFile] = useState<File | null>(null);
  const [bitrateKbps, setBitrateKbps] = useState(1200);
  const [result, setResult] = useState<Blob | null>(null);
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState("");
  const [resultPreviewUrl, setResultPreviewUrl] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sessionRef = useRef<CompressionSession | null>(null);
  const runIdRef = useRef(0);

  useEffect(
    () => () => {
      if (sourcePreviewUrl) URL.revokeObjectURL(sourcePreviewUrl);
    },
    [sourcePreviewUrl],
  );

  useEffect(
    () => () => {
      if (resultPreviewUrl) URL.revokeObjectURL(resultPreviewUrl);
    },
    [resultPreviewUrl],
  );

  const cleanupSession = useCallback((session: CompressionSession) => {
    if (session.cleaned) return;
    session.cleaned = true;
    session.controller.abort();
    if (session.recorder && session.recorder.state !== "inactive") {
      try {
        session.recorder.stop();
      } catch {
        // The recorder may already be stopping after playback ended.
      }
    }
    session.stream?.getTracks().forEach((track) => track.stop());
    session.video.pause();
    session.video.removeAttribute("src");
    session.video.load();
    URL.revokeObjectURL(session.url);
  }, []);

  const cancelCompression = useCallback(() => {
    runIdRef.current += 1;
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session) cleanupSession(session);
    setIsRunning(false);
    setProgress("");
  }, [cleanupSession]);

  const updateBitrate = (value: number) => {
    cancelCompression();
    setResult(null);
    setResultPreviewUrl("");
    setError("");
    setBitrateKbps(value);
  };

  useEffect(
    () => () => {
      runIdRef.current += 1;
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session) cleanupSession(session);
    },
    [cleanupSession],
  );

  const compress = async () => {
    if (!file || !videoRef.current || sessionRef.current) return;
    const runId = ++runIdRef.current;
    const sourceFile = file;
    const video = videoRef.current;

    if (sourceFile.size > MAX_VIDEO_FILE_BYTES) {
      setError(text.fileTooLarge);
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setError(text.unsupported);
      return;
    }
    const mimeType = bestRecorderMimeType();
    const captureStream = getVideoCaptureStreamFactory(video);
    if (!mimeType || !captureStream) {
      setError(text.unsupported);
      return;
    }

    const session: CompressionSession = {
      id: runId,
      controller: new AbortController(),
      video,
      url: URL.createObjectURL(sourceFile),
      stream: null,
      recorder: null,
      cleaned: false,
    };
    sessionRef.current = session;
    setIsRunning(true);
    setError("");
    setProgress("0%");
    setResult(null);
    setResultPreviewUrl("");

    try {
      video.muted = true;
      video.src = session.url;
      await waitForMetadata(video, session.controller.signal);
      if (session.id !== runIdRef.current) return;
      if (!Number.isFinite(video.duration) || video.duration <= 0) {
        throw new Error("invalid-duration");
      }
      if (video.duration > MAX_VIDEO_DURATION_SECONDS) {
        throw new Error("duration-too-long");
      }

      video.currentTime = 0;
      session.stream = captureStream();
      if (
        session.stream.getVideoTracks().length === 0 ||
        !session.stream.getTracks().some((track) => track.readyState === "live")
      ) {
        throw new Error("capture-unavailable");
      }
      session.recorder = new MediaRecorder(session.stream, {
        mimeType,
        videoBitsPerSecond: clampBitrateKbps(bitrateKbps) * 1000,
      });
      const outputPromise = recordVideo(
        video,
        session.recorder,
        mimeType,
        session.controller.signal,
        (percent) => {
          if (session.id === runIdRef.current) setProgress(`${percent}%`);
        },
      );
      const output = await Promise.all([video.play(), outputPromise]).then(
        ([, blob]) => blob,
      );
      if (session.id !== runIdRef.current) return;
      if (output.size === 0 || !output.type.startsWith("video/")) {
        throw new Error("empty-output");
      }
      setResult(output);
      setResultPreviewUrl(URL.createObjectURL(output));
      setProgress("100%");
    } catch (cause) {
      if (session.id !== runIdRef.current) return;
      const reason = cause instanceof Error ? cause.message : "";
      const errorText =
        reason === "duration-too-long"
          ? text.durationTooLong
          : reason === "metadata-timeout" || reason === "recording-timeout"
            ? text.timeout
            : reason === "output-too-large"
              ? text.outputTooLarge
              : reason === "decode-failed" || reason === "invalid-duration"
                ? text.invalid
                : reason === "cancelled"
                  ? ""
                  : reason === "capture-unavailable"
                    ? text.unsupported
                    : text.failed;
      setError(errorText);
    } finally {
      cleanupSession(session);
      if (sessionRef.current === session) sessionRef.current = null;
      if (session.id === runIdRef.current) setIsRunning(false);
    }
  };

  return (
    <ToolSection title={text.title}>
      <ToolFileDrop
        accept="video/*,.mp4,.m4v,.mov,.webm,.ogv,.ogg,.avi,.mkv"
        currentFileText={file ? file.name : null}
        dropHint={text.dropHint}
        inputAriaLabel={text.input}
        label={text.input}
        onSelectFiles={(files) => {
          cancelCompression();
          const selected = files[0];
          if (!selected || !isVideoFile(selected)) {
            setFile(null);
            setSourcePreviewUrl("");
            setResult(null);
            setResultPreviewUrl("");
            setError(text.invalid);
            return;
          }
          if (selected.size > MAX_VIDEO_FILE_BYTES) {
            setFile(null);
            setSourcePreviewUrl("");
            setResult(null);
            setResultPreviewUrl("");
            setError(text.fileTooLarge);
            return;
          }
          setFile(selected);
          setSourcePreviewUrl(URL.createObjectURL(selected));
          setError("");
          setProgress("");
          setResult(null);
          setResultPreviewUrl("");
        }}
      />

      <ToolField label={text.bitrate}>
        <ToolInput
          aria-label={text.bitrate}
          max={6000}
          min={300}
          onChange={(event) =>
            updateBitrate(sanitizeIntInput(event.target.value, 1200, 300, 6000))
          }
          type="number"
          value={bitrateKbps}
        />
      </ToolField>

      <p className="text-sm text-muted-foreground">{text.disclaimer}</p>
      <video aria-label={text.input} className="hidden" ref={videoRef}>
        <track kind="captions" />
      </video>

      <ToolActions
        actions={[
          {
            label: isRunning ? text.running : text.compress,
            onClick: () => {
              void compress();
            },
            disabled: !file || isRunning,
          },
          {
            label: text.download,
            onClick: () => {
              if (!result || !file) return;
              downloadBlob(result, compressedVideoName(file.name, result.type));
            },
            disabled: !result || !file || isRunning,
          },
          ...(isRunning
            ? [
                {
                  label: text.cancel,
                  onClick: cancelCompression,
                  variant: "outline" as const,
                },
              ]
            : [
                {
                  label: shared.buttons.clear,
                  onClick: () => {
                    cancelCompression();
                    setFile(null);
                    setSourcePreviewUrl("");
                    setResult(null);
                    setResultPreviewUrl("");
                    setBitrateKbps(1200);
                    setError("");
                  },
                  disabled: !file && !result && !error,
                },
              ]),
        ]}
      />

      {file && sourcePreviewUrl ? (
        <div className="grid gap-4 md:grid-cols-2">
          <ToolField label={text.originalPreview}>
            <video
              aria-label={text.originalPreview}
              className="max-h-80 w-full rounded-lg bg-black object-contain"
              controls
              preload="metadata"
              src={sourcePreviewUrl}
            />
          </ToolField>
          {result && resultPreviewUrl ? (
            <ToolField label={text.compressedPreview}>
              <video
                aria-label={text.compressedPreview}
                className="max-h-80 w-full rounded-lg bg-black object-contain"
                controls
                preload="metadata"
                src={resultPreviewUrl}
              />
            </ToolField>
          ) : null}
        </div>
      ) : null}
      {file && result ? (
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

      {progress ? (
        <p className="text-sm text-muted-foreground" role="status">
          {text.progress.replace("{percent}", progress)}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </ToolSection>
  );
}

function formatBytes(bytes: number, language: Language): string {
  return `${new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(bytes / (1024 * 1024))} MiB`;
}

function formatPercent(value: number, language: Language): string {
  return new Intl.NumberFormat(language, {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(value);
}
