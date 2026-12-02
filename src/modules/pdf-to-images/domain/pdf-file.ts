export const MAX_PDF_FILE_BYTES = 30 * 1024 * 1024;
export const MAX_PDF_PAGES = 100;
export const MAX_PAGE_PIXELS = 12_000_000;
export const MAX_TOTAL_PIXELS = 40_000_000;
export const MAX_PDF_IMAGE_OUTPUT_BYTES = 100 * 1024 * 1024;

export function canAddPdfImageOutput(
  currentBytes: number,
  nextBytes: number,
): boolean {
  return (
    Number.isSafeInteger(currentBytes) &&
    Number.isSafeInteger(nextBytes) &&
    currentBytes >= 0 &&
    nextBytes >= 0 &&
    currentBytes + nextBytes <= MAX_PDF_IMAGE_OUTPUT_BYTES
  );
}

export function isPdfFile(file: File): boolean {
  return (
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
  );
}

export function getPagePixelCount(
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

export function toPageImageName(fileName: string, page: number): string {
  const base = fileName.replace(/\.[^.]+$/, "") || "document";
  const suffix = String(page).padStart(3, "0");
  return `${base}-page-${suffix}.png`;
}

export function clampScale(value: number): number {
  if (!Number.isFinite(value)) return 1.5;
  return Math.min(3, Math.max(1, value));
}

export function parsePageSelection(
  selection: string,
  pageCount: number,
): number[] | null {
  if (
    !Number.isInteger(pageCount) ||
    pageCount < 1 ||
    pageCount > MAX_PDF_PAGES
  )
    return null;
  const source = selection.trim();
  if (!source)
    return Array.from({ length: pageCount }, (_, index) => index + 1);
  if (source.length > 500) return null;

  const pages = new Set<number>();
  for (const rawPart of source.split(",")) {
    const part = rawPart.trim();
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!match) return null;
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 1 ||
      end < start ||
      end > pageCount
    ) {
      return null;
    }
    for (let page = start; page <= end; page += 1) pages.add(page);
    if (pages.size > MAX_PDF_PAGES) return null;
  }
  return pages.size > 0 ? Array.from(pages).sort((a, b) => a - b) : null;
}
