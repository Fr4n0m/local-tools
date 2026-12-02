import { z } from "zod";

const videoCompressorSchema = z.object({
  bitrateKbps: z.coerce.number().finite().catch(1200),
  fileName: z.string().trim().max(260).catch("video"),
});

export const MAX_VIDEO_FILE_BYTES = 200 * 1024 * 1024;
export const MAX_VIDEO_DURATION_SECONDS = 5 * 60;
export const MAX_VIDEO_OUTPUT_BYTES = 250 * 1024 * 1024;
export const MAX_VIDEO_RECORDING_MS = 10 * 60 * 1000;

const VIDEO_EXTENSIONS = /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv)$/i;

export function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || VIDEO_EXTENSIONS.test(file.name);
}

export function clampBitrateKbps(value: number): number {
  const parsed = videoCompressorSchema.parse({
    bitrateKbps: value,
    fileName: "video",
  });
  if (!Number.isFinite(parsed.bitrateKbps)) return 1200;
  return Math.max(300, Math.min(6000, Math.round(parsed.bitrateKbps)));
}

export function compressedVideoName(
  fileName: string,
  mimeType: string,
): string {
  const parsed = videoCompressorSchema.parse({
    bitrateKbps: 1200,
    fileName,
  });
  const base = parsed.fileName.replace(/\.[^.]+$/, "") || "video";
  const normalizedMime = mimeType.split(";")[0].trim().toLowerCase();
  const extension =
    normalizedMime === "video/mp4"
      ? "mp4"
      : normalizedMime === "video/ogg"
        ? "ogv"
        : normalizedMime === "video/webm"
          ? "webm"
          : "bin";
  return `${base}-compressed.${extension}`;
}

export function bestRecorderMimeType(): string | null {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  ) {
    return null;
  }

  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
  ];

  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime)) ?? null;
}

export function getVideoCaptureStreamFactory(
  video: HTMLVideoElement,
): (() => MediaStream) | null {
  const captureVideo = video as HTMLVideoElement & {
    captureStream?: () => MediaStream;
    mozCaptureStream?: () => MediaStream;
  };
  const factory = captureVideo.captureStream ?? captureVideo.mozCaptureStream;
  return factory ? () => factory.call(video) : null;
}
