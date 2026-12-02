import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HeicToJpgTool } from "@/modules/heic-to-jpg/presentation/components/heic-to-jpg-tool";
import { downloadBlob } from "@/shared/lib/download";
import { notifyError } from "@/shared/lib/notify";

const heic2anyMock = vi.fn();
vi.mock("heic2any", () => ({
  default: (...args: unknown[]) => heic2anyMock(...args),
}));
vi.mock("@/shared/lib/download", () => ({ downloadBlob: vi.fn() }));
vi.mock("@/shared/lib/notify", () => ({ notifyError: vi.fn() }));

const downloadMock = vi.mocked(downloadBlob);
const createObjectUrlDescriptor = Object.getOwnPropertyDescriptor(
  URL,
  "createObjectURL",
);
const revokeObjectUrlDescriptor = Object.getOwnPropertyDescriptor(
  URL,
  "revokeObjectURL",
);

describe("HeicToJpgTool", () => {
  let objectUrlIndex = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    objectUrlIndex = 0;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => `blob:heic-test-${++objectUrlIndex}`),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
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
  });

  function selectFiles(files: File[]) {
    fireEvent.change(screen.getByLabelText("Select HEIC/HEIF files"), {
      target: { files },
    });
  }

  it("converts and downloads the retained blob without fetching its preview URL", async () => {
    const converted = new Blob(["jpg data"], { type: "image/jpeg" });
    heic2anyMock.mockResolvedValue(converted);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<HeicToJpgTool language="en" />);

    selectFiles([
      new File(["heic data"], "portrait.heic", { type: "image/heic" }),
    ]);
    fireEvent.click(
      screen.getByRole("button", { name: "Press the camera to convert" }),
    );

    const download = await screen.findByRole("button", {
      name: "Download converted JPG image",
    });
    fireEvent.click(download);

    await waitFor(() =>
      expect(heic2anyMock).toHaveBeenCalledWith({
        blob: expect.any(File),
        toType: "image/jpeg",
        quality: 0.85,
        multiple: true,
      }),
    );
    expect(downloadMock).toHaveBeenCalledWith(converted, "portrait.jpg");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("clears a prior valid selection when only unsupported files are selected", () => {
    render(<HeicToJpgTool language="en" />);
    selectFiles([new File(["heic"], "photo.heic", { type: "image/heic" })]);
    expect(screen.getByText("Current file: photo.heic")).toBeInTheDocument();

    selectFiles([new File(["png"], "photo.png", { type: "image/png" })]);

    expect(screen.queryByText("Current file: photo.heic")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Only HEIC/HEIF files are supported.",
    );
    expect(
      screen.queryByRole("button", { name: "Press the camera to convert" }),
    ).toBeNull();
  });

  it("discards an in-flight conversion when quality changes before the result arrives", async () => {
    let resolveConversion: ((blob: Blob) => void) | undefined;
    heic2anyMock.mockReturnValue(
      new Promise<Blob>((resolve) => {
        resolveConversion = resolve;
      }),
    );
    render(<HeicToJpgTool language="en" />);

    selectFiles([
      new File(["heic data"], "portrait.heic", { type: "image/heic" }),
    ]);
    fireEvent.click(
      screen.getByRole("button", { name: "Press the camera to convert" }),
    );
    await waitFor(() => expect(heic2anyMock).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByRole("slider", { name: "85%" }), {
      target: { value: "0.9" },
    });
    await act(async () => {
      resolveConversion?.(new Blob(["late jpg"], { type: "image/jpeg" }));
    });

    await waitFor(() =>
      expect(screen.getByRole("slider", { name: "90%" })).toBeVisible(),
    );
    expect(
      screen.queryByRole("button", { name: "Download converted JPG image" }),
    ).not.toBeInTheDocument();
    expect(downloadMock).not.toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("keeps duplicate source names as distinct files in the batch ZIP", async () => {
    heic2anyMock.mockResolvedValue(
      new Blob(["jpg data"], { type: "image/jpeg" }),
    );
    render(<HeicToJpgTool language="en" />);

    selectFiles([
      new File(["first"], "portrait.heic", { type: "image/heic" }),
      new File(["second"], "portrait.heic", { type: "image/heic" }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Convert all (ZIP)" }));

    await waitFor(() => expect(downloadMock).toHaveBeenCalledTimes(1));
    const archiveBlob = downloadMock.mock.calls[0][0];
    expect(downloadMock).toHaveBeenCalledWith(archiveBlob, "heic-to-jpg.zip");
    const archive = unzipSync(new Uint8Array(await archiveBlob.arrayBuffer()));
    expect(Object.keys(archive)).toEqual(["portrait.jpg", "portrait-2.jpg"]);
    expect(heic2anyMock).toHaveBeenCalledTimes(2);
  });

  it("exports successful files and reports failed files in a partial batch", async () => {
    heic2anyMock
      .mockResolvedValueOnce(new Blob(["first jpg"], { type: "image/jpeg" }))
      .mockRejectedValueOnce(new Error("unsupported image"));
    render(<HeicToJpgTool language="en" />);

    selectFiles([
      new File(["first"], "first.heic", { type: "image/heic" }),
      new File(["broken"], "broken.heic", { type: "image/heic" }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Convert all (ZIP)" }));

    await waitFor(() => expect(downloadMock).toHaveBeenCalledTimes(1));
    const archiveBlob = downloadMock.mock.calls[0][0];
    const archive = unzipSync(new Uint8Array(await archiveBlob.arrayBuffer()));
    expect(Object.keys(archive)).toEqual(["first.jpg"]);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "broken.heic: This file could not be converted.",
    );
    expect(vi.mocked(notifyError)).toHaveBeenCalledWith(
      "ZIP created with 1 of 2 files; some could not be converted.",
    );
  });

  it("rejects a converted JPG above the per-file output limit", async () => {
    const oversizedJpg = new Blob([new Uint8Array(24 * 1024 * 1024 + 1)], {
      type: "image/jpeg",
    });
    heic2anyMock.mockResolvedValue(oversizedJpg);
    render(<HeicToJpgTool language="en" />);

    selectFiles([new File(["heic"], "oversized.heic", { type: "image/heic" })]);
    fireEvent.click(
      screen.getByRole("button", { name: "Press the camera to convert" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "oversized.heic: The JPG exceeds the 24 MiB output limit.",
    );
    expect(
      screen.queryByRole("button", { name: "Download converted JPG image" }),
    ).not.toBeInTheDocument();
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it("stops a batch when the cumulative converted output exceeds its limit", async () => {
    heic2anyMock
      .mockResolvedValueOnce(
        new Blob([new Uint8Array(23 * 1024 * 1024)], { type: "image/jpeg" }),
      )
      .mockResolvedValueOnce(
        new Blob([new Uint8Array(18 * 1024 * 1024)], { type: "image/jpeg" }),
      );
    render(<HeicToJpgTool language="en" />);

    selectFiles([
      new File(["first"], "first.heic", { type: "image/heic" }),
      new File(["second"], "second.heic", { type: "image/heic" }),
      new File(["third"], "third.heic", { type: "image/heic" }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Convert all (ZIP)" }));

    await waitFor(() => expect(downloadMock).toHaveBeenCalledTimes(1));
    const archiveBlob = downloadMock.mock.calls[0][0];
    const archive = unzipSync(new Uint8Array(await archiveBlob.arrayBuffer()));
    expect(Object.keys(archive)).toEqual(["first.jpg"]);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "second.heic: The batch exceeds the 40 MiB output limit.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "third.heic: The batch exceeds the 40 MiB output limit.",
    );
    expect(heic2anyMock).toHaveBeenCalledTimes(2);
  });

  it("cancels the batch after the active file settles and skips remaining files", async () => {
    let resolveConversion: ((blob: Blob) => void) | undefined;
    heic2anyMock.mockReturnValue(
      new Promise<Blob>((resolve) => {
        resolveConversion = resolve;
      }),
    );
    render(<HeicToJpgTool language="en" />);

    selectFiles([
      new File(["first"], "first.heic", { type: "image/heic" }),
      new File(["second"], "second.heic", { type: "image/heic" }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Convert all (ZIP)" }));
    await waitFor(() => expect(heic2anyMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Cancel conversion" }));
    await act(async () => {
      resolveConversion?.(new Blob(["late jpg"], { type: "image/jpeg" }));
    });

    expect(
      await screen.findByText(
        "Conversion cancelled. Remaining files were skipped.",
      ),
    ).toHaveAttribute("role", "status");
    expect(heic2anyMock).toHaveBeenCalledTimes(1);
    expect(downloadMock).not.toHaveBeenCalled();
    expect(vi.mocked(notifyError)).not.toHaveBeenCalled();
  });
});
