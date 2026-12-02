import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ImageCompressorTool } from "@/modules/image-compressor/presentation/components/image-compressor-tool";
import { downloadBlob } from "@/shared/lib/download";

vi.mock("@/shared/lib/download", () => ({ downloadBlob: vi.fn() }));

const downloadMock = vi.mocked(downloadBlob);
const createObjectUrlDescriptor = Object.getOwnPropertyDescriptor(
  URL,
  "createObjectURL",
);
const revokeObjectUrlDescriptor = Object.getOwnPropertyDescriptor(
  URL,
  "revokeObjectURL",
);

describe("ImageCompressorTool", () => {
  const OriginalImage = global.Image;
  let objectUrlIndex = 0;
  let canvasDimensions: Array<[number, number]>;

  beforeEach(() => {
    vi.clearAllMocks();
    objectUrlIndex = 0;
    canvasDimensions = [];
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => `blob:image-compressor-${++objectUrlIndex}`),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value: vi.fn(() => ({ drawImage: vi.fn() })),
    });
    Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
      configurable: true,
      value: function (this: HTMLCanvasElement, callback: BlobCallback) {
        canvasDimensions.push([this.width, this.height]);
        callback(new Blob(["compressed"], { type: "image/jpeg" }));
      },
    });
    global.Image = class MockImage {
      onload: null | (() => void) = null;
      onerror: null | (() => void) = null;
      naturalWidth = 2400;
      naturalHeight = 1200;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    } as unknown as typeof Image;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (createObjectUrlDescriptor) {
      Object.defineProperty(URL, "createObjectURL", createObjectUrlDescriptor);
    } else {
      Reflect.deleteProperty(URL, "createObjectURL");
    }
    if (revokeObjectUrlDescriptor) {
      Object.defineProperty(URL, "revokeObjectURL", revokeObjectUrlDescriptor);
    } else {
      Reflect.deleteProperty(URL, "revokeObjectURL");
    }
    global.Image = OriginalImage;
  });

  function selectFiles(files: File[]) {
    fireEvent.change(screen.getByLabelText("Select images"), {
      target: { files },
    });
  }

  it("keeps aspect ratio at the selected maximum edge and downloads with the output extension", async () => {
    render(<ImageCompressorTool language="en" />);
    selectFiles([new File(["source"], "photo.png", { type: "image/png" })]);

    fireEvent.click(screen.getByRole("button", { name: "Maximum dimension" }));
    fireEvent.click(
      screen.getByRole("option", { name: "Web · 1280 px max edge" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Press the camera to compress" }),
    );

    const photo = await screen.findByRole("button", {
      name: "Download compressed image",
    });
    await waitFor(() => expect(canvasDimensions[0]).toEqual([1280, 640]));
    fireEvent.click(photo);

    expect(downloadMock).toHaveBeenCalledWith(
      expect.any(Blob),
      "compressed-photo.jpg",
    );
  });

  it("rejects an oversized source before decoding it", async () => {
    const imageLoad = vi.fn();
    global.Image = class UnusedImage {
      onload: null | (() => void) = null;
      onerror: null | (() => void) = null;
      set src(_value: string) {
        imageLoad();
      }
    } as unknown as typeof Image;
    render(<ImageCompressorTool language="en" />);
    const oversized = new File(
      [new Uint8Array(16 * 1024 * 1024 + 1)],
      "large.png",
      {
        type: "image/png",
      },
    );
    selectFiles([oversized]);
    fireEvent.click(
      screen.getByRole("button", { name: "Press the camera to compress" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Each source image must be 16 MiB or smaller.",
    );
    expect(imageLoad).not.toHaveBeenCalled();
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it("cancels a pending encode and discards its late canvas result when the preset changes", async () => {
    let finishEncoding: BlobCallback | null = null;
    Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
      configurable: true,
      value: (callback: BlobCallback) => {
        finishEncoding = callback;
      },
    });
    render(<ImageCompressorTool language="en" />);
    selectFiles([new File(["source"], "photo.png", { type: "image/png" })]);
    fireEvent.click(
      screen.getByRole("button", { name: "Press the camera to compress" }),
    );

    await waitFor(() => expect(finishEncoding).toBeTypeOf("function"));
    fireEvent.click(screen.getByRole("button", { name: "Maximum dimension" }));
    fireEvent.click(
      screen.getByRole("option", { name: "Web · 1280 px max edge" }),
    );
    const resolveEncoding = finishEncoding as BlobCallback | null;
    resolveEncoding?.(new Blob(["late"], { type: "image/jpeg" }));

    await waitFor(() =>
      expect(URL.revokeObjectURL).toHaveBeenCalledWith(
        "blob:image-compressor-2",
      ),
    );
    expect(
      screen.queryByRole("button", { name: "Download compressed image" }),
    ).not.toBeInTheDocument();
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it("applies the maximum-edge preset to each batch image and disambiguates duplicate names", async () => {
    render(<ImageCompressorTool language="en" />);
    selectFiles([
      new File(["first"], "photo.png", { type: "image/png" }),
      new File(["second"], "photo.png", { type: "image/png" }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Maximum dimension" }));
    fireEvent.click(
      screen.getByRole("option", { name: "Web · 1280 px max edge" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Compress all (ZIP)" }));

    await waitFor(() => expect(downloadMock).toHaveBeenCalledTimes(1));
    expect(canvasDimensions).toEqual([
      [1280, 640],
      [1280, 640],
    ]);
    const archiveBlob = downloadMock.mock.calls[0][0];
    expect(archiveBlob).toBeInstanceOf(Blob);
    const archive = unzipSync(new Uint8Array(await archiveBlob.arrayBuffer()));
    expect(Object.keys(archive)).toEqual([
      "photo-compressed.jpg",
      "photo-compressed-2.jpg",
    ]);
    expect(strFromU8(archive["photo-compressed.jpg"])).toBe("compressed");
  });
});
