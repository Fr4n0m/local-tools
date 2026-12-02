import { describe, expect, it } from "vitest";

import {
  clampScale,
  canAddPdfImageOutput,
  getPagePixelCount,
  MAX_PDF_IMAGE_OUTPUT_BYTES,
  parsePageSelection,
  toPageImageName,
} from "@/modules/pdf-to-images/domain/pdf-file";

describe("pdf-file helpers", () => {
  it("clamps scale", () => {
    expect(clampScale(0)).toBe(1);
    expect(clampScale(2)).toBe(2);
    expect(clampScale(9)).toBe(3);
  });

  it("builds page names", () => {
    expect(toPageImageName("doc.pdf", 1)).toBe("doc-page-001.png");
  });

  it("bounds cumulative PNG output before retaining another rendered page", () => {
    expect(canAddPdfImageOutput(MAX_PDF_IMAGE_OUTPUT_BYTES - 10, 10)).toBe(
      true,
    );
    expect(canAddPdfImageOutput(MAX_PDF_IMAGE_OUTPUT_BYTES - 10, 11)).toBe(
      false,
    );
    expect(canAddPdfImageOutput(0, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it("parses ascending page ranges and removes duplicates", () => {
    expect(parsePageSelection("1, 3-5, 4", 6)).toEqual([1, 3, 4, 5]);
    expect(parsePageSelection("", 3)).toEqual([1, 2, 3]);
  });

  it("rejects malformed, descending, out-of-range, and oversized page selections", () => {
    expect(parsePageSelection("3-1", 4)).toBeNull();
    expect(parsePageSelection("1, 9", 4)).toBeNull();
    expect(parsePageSelection("1;2", 4)).toBeNull();
    expect(parsePageSelection("1", 101)).toBeNull();
  });

  it("rounds page dimensions up and rejects invalid pixel counts", () => {
    expect(getPagePixelCount(2000.1, 2000)).toBe(4_002_000);
    expect(getPagePixelCount(0, 100)).toBeNull();
    expect(getPagePixelCount(Number.POSITIVE_INFINITY, 100)).toBeNull();
  });
});
