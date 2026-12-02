function toUtf8Bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function fromUtf8Bytes(value: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(value);
}

function bytesToBinary(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(
      String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)),
    );
  }
  return chunks.join("");
}

function binaryToBytes(binary: string): Uint8Array {
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function normalizeBase64(input: string): string {
  return input.replace(/\s+/g, "");
}

export function normalizeBase64Url(input: string): string {
  const normalized = normalizeBase64(input)
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const remainder = normalized.length % 4;
  if (remainder === 0) {
    return normalized;
  }
  return normalized.padEnd(normalized.length + (4 - remainder), "=");
}

function hasCanonicalPaddingBits(input: string): boolean {
  const data = input.replace(/=+$/, "");
  const remainder = data.length % 4;
  if (remainder === 0) return true;

  const lastSextet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(
      data[data.length - 1],
    );
  if (lastSextet < 0) return false;
  if (remainder === 2) return (lastSextet & 0b1111) === 0;
  if (remainder === 3) return (lastSextet & 0b11) === 0;
  return false;
}

export function isValidBase64(input: string): boolean {
  const normalized = normalizeBase64(input);
  if (normalized.length === 0 || normalized.length % 4 !== 0) {
    return false;
  }
  return (
    /^[A-Za-z0-9+/]+={0,2}$/.test(normalized) &&
    hasCanonicalPaddingBits(normalized)
  );
}

export function isValidBase64Url(input: string): boolean {
  const normalized = normalizeBase64(input);
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(normalized)) return false;
  const unpaddedLength = normalized.replace(/=+$/, "").length;
  const padding = normalized.length - unpaddedLength;
  const remainder = unpaddedLength % 4;
  if (remainder === 1) return false;
  const hasValidLength =
    padding === 0
      ? remainder !== 0 || normalized.length % 4 === 0
      : normalized.length % 4 === 0 &&
        ((padding === 1 && remainder === 3) ||
          (padding === 2 && remainder === 2));
  return hasValidLength && hasCanonicalPaddingBits(normalized);
}

export function encodeBase64(input: string): string {
  const bytes = toUtf8Bytes(input);
  return btoa(bytesToBinary(bytes));
}

export function encodeBase64Url(input: string): string {
  return encodeBase64(input)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function decodeBase64(
  input: string,
): { ok: true; value: string } | { ok: false } {
  try {
    if (!isValidBase64(input)) return { ok: false };
    const binary = atob(normalizeBase64(input));
    return { ok: true, value: fromUtf8Bytes(binaryToBytes(binary)) };
  } catch {
    return { ok: false };
  }
}

export function decodeBase64Url(
  input: string,
): { ok: true; value: string } | { ok: false } {
  if (!isValidBase64Url(input)) return { ok: false };
  try {
    const binary = atob(normalizeBase64Url(input));
    return { ok: true, value: fromUtf8Bytes(binaryToBytes(binary)) };
  } catch {
    return { ok: false };
  }
}

export function toDataUrl(base64: string, mimeType: string): string {
  const normalizedMime = mimeType.trim();
  const safeMime = /^[a-z\d][a-z\d!#$&^_.+-]*\/[a-z\d][a-z\d!#$&^_.+-]*$/i.test(
    normalizedMime,
  )
    ? normalizedMime
    : "text/plain";
  return `data:${safeMime};base64,${normalizeBase64(base64)}`;
}

export function parseDataUrl(
  input: string,
): { ok: true; mimeType: string; base64: string } | { ok: false } {
  const match = input.match(/^data:([^;,]+)?;base64,([\s\S]*)$/i);
  if (!match) {
    return { ok: false };
  }

  const mimeType = match[1] || "text/plain";
  if (!/^[a-z\d][a-z\d!#$&^_.+-]*\/[a-z\d][a-z\d!#$&^_.+-]*$/i.test(mimeType)) {
    return { ok: false };
  }

  const base64 = normalizeBase64(match[2]);
  if (!base64 || !isValidBase64(base64)) return { ok: false };

  return {
    ok: true,
    mimeType,
    base64,
  };
}
