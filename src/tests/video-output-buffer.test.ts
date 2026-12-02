import { describe, expect, it } from "vitest";

import { VideoOutputBuffer } from "@/modules/video-compressor/domain/video-output-buffer";

describe("VideoOutputBuffer", () => {
  it("releases retained chunks and fails closed when a chunk exceeds the limit", () => {
    const output = new VideoOutputBuffer(5);

    expect(output.append(new Blob(["123"]))).toBe(true);
    expect(output.size).toBe(3);
    expect(output.append(new Blob(["456"]))).toBe(false);
    expect(output.size).toBe(0);
    expect(output.chunkCount).toBe(0);
    expect(output.toBlob("video/webm")).toBeNull();
    expect(output.append(new Blob(["x"]))).toBe(false);
  });

  it("keeps output exactly at the configured byte limit", () => {
    const output = new VideoOutputBuffer(5);

    expect(output.append(new Blob(["123"]))).toBe(true);
    expect(output.append(new Blob(["45"]))).toBe(true);

    const blob = output.toBlob("video/webm");
    expect(blob?.size).toBe(5);
    expect(blob?.type).toBe("video/webm");
    expect(output.size).toBe(0);
    expect(output.toBlob("video/webm")).toBeNull();
  });

  it("rejects invalid limits", () => {
    expect(() => new VideoOutputBuffer(0)).toThrow(RangeError);
    expect(() => new VideoOutputBuffer(Number.MAX_SAFE_INTEGER + 1)).toThrow(
      RangeError,
    );
  });
});
