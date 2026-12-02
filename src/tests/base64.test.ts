import { describe, expect, it } from "vitest";

import { base64UseCase } from "@/modules/base64-tool/application/base64-use-case";

describe("base64UseCase", () => {
  it("encodes and decodes utf-8", () => {
    const encoded = base64UseCase.encode("hola ñ");
    const decoded = base64UseCase.decode(encoded);

    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.value).toBe("hola ñ");
    }
  });

  it("handles invalid input", () => {
    expect(base64UseCase.decode("%%%").ok).toBe(false);
  });

  it("supports base64url", () => {
    const encoded = base64UseCase.encodeUrl("hola ñ");
    const decoded = base64UseCase.decodeUrl(encoded);

    expect(base64UseCase.isValidUrl(encoded)).toBe(true);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.value).toBe("hola ñ");
    }
  });

  it("rejects malformed Base64URL padding and impossible lengths", () => {
    for (const value of ["A", "ab=", "ab===", "ab=c", "ab+/"]) {
      expect(base64UseCase.isValidUrl(value), value).toBe(false);
      expect(base64UseCase.decodeUrl(value).ok, value).toBe(false);
    }
    expect(base64UseCase.isValidUrl("aGk")).toBe(true);
    expect(base64UseCase.isValidUrl("aGk=")).toBe(true);
  });

  it("rejects non-canonical unused padding bits", () => {
    expect(base64UseCase.isValid("Zg==")).toBe(true);
    expect(base64UseCase.decode("Zg==")).toEqual({ ok: true, value: "f" });
    expect(base64UseCase.isValid("Zh==")).toBe(false);
    expect(base64UseCase.decode("Zh==")).toEqual({ ok: false });
    expect(base64UseCase.isValidUrl("Zg")).toBe(true);
    expect(base64UseCase.decodeUrl("Zg")).toEqual({ ok: true, value: "f" });
    expect(base64UseCase.isValidUrl("Zh")).toBe(false);
    expect(base64UseCase.decodeUrl("Zh")).toEqual({ ok: false });
    expect(base64UseCase.parseDataUrl("data:text/plain;base64,Zh==")).toEqual({
      ok: false,
    });
  });

  it("rejects malformed UTF-8 bytes instead of returning replacement characters", () => {
    expect(base64UseCase.decode("/w==")).toEqual({ ok: false });
    expect(base64UseCase.decodeUrl("_w")).toEqual({ ok: false });
    expect(base64UseCase.parseDataUrl("data:text/plain;base64,/w==")).toEqual({
      ok: true,
      mimeType: "text/plain",
      base64: "/w==",
    });
    expect(base64UseCase.decode("4pyT")).toEqual({ ok: true, value: "✓" });
  });

  it("rejects malformed payload bytes in data URLs", () => {
    expect(base64UseCase.parseDataUrl("data:image/png;base64,%%%").ok).toBe(
      false,
    );
    expect(
      base64UseCase.parseDataUrl("data:image/png;base64,aGVsbG8=").ok,
    ).toBe(true);
  });

  it("parses data urls", () => {
    const dataUrl = base64UseCase.toDataUrl("aGVsbG8=", "text/plain");
    const parsed = base64UseCase.parseDataUrl(dataUrl);

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.mimeType).toBe("text/plain");
      expect(parsed.base64).toBe("aGVsbG8=");
    }
  });
});
