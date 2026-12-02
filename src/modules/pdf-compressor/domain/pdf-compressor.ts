export const MAX_PDF_FILE_BYTES = 30 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;
export const MAX_PAGE_PIXELS = 12_000_000;
export const MAX_TOTAL_PIXELS = 40_000_000;
export const MAX_COMPRESSED_PDF_BYTES = 100 * 1024 * 1024;
export const MAX_EMBEDDED_JPEG_BYTES = 96 * 1024 * 1024;

export function getPdfPagePixelCount(
  width: number,
  height: number,
): number | null {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const pixels = Math.ceil(width) * Math.ceil(height);
  return Number.isSafeInteger(pixels) ? pixels : null;
}

export function isPdfFile(file: File): boolean {
  return (
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
  );
}

export function clampScale(value: number): number {
  if (!Number.isFinite(value)) return 0.75;
  return Math.max(0.3, Math.min(1, Number(value.toFixed(2))));
}

export function clampQuality(value: number): number {
  if (!Number.isFinite(value)) return 0.7;
  return Math.max(0.3, Math.min(0.95, Number(value.toFixed(2))));
}

export function compressedPdfName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "") || "document";
  return `${base}-compressed.pdf`;
}
