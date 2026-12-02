import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PdfCompressorTool } from "@/modules/pdf-compressor/presentation/components/pdf-compressor-tool";

const pdfJsMocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  GlobalWorkerOptions: { workerSrc: "mock-worker" },
}));

vi.mock("pdfjs-dist", () => pdfJsMocks);
vi.mock("pdf-lib", () => ({
  PDFDocument: { create: vi.fn() },
}));
vi.mock("@/shared/lib/download", () => ({ downloadBlob: vi.fn() }));

describe("PdfCompressorTool lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value: vi.fn(() => ({})),
    });
    Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", {
      configurable: true,
      value: (callback: BlobCallback) =>
        callback(new Blob(["jpeg"], { type: "image/jpeg" })),
    });
  });

  it("cancels an active render without exposing a stale downloadable result", async () => {
    let rejectRender: ((reason: Error) => void) | undefined;
    const renderTask = {
      promise: new Promise<void>((_resolve, reject) => {
        rejectRender = reject;
      }),
      cancel: vi.fn(() => rejectRender?.(new Error("render cancelled"))),
    };
    const page = {
      getViewport: () => ({ width: 20, height: 30 }),
      render: () => renderTask,
      cleanup: vi.fn(),
    };
    pdfJsMocks.getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 1,
        getPage: vi.fn().mockResolvedValue(page),
      }),
      destroy: vi.fn().mockResolvedValue(undefined),
    });

    const { PDFDocument } = await import("pdf-lib");
    vi.mocked(PDFDocument.create).mockResolvedValue({
      embedJpg: vi.fn().mockResolvedValue({ width: 20, height: 30 }),
      addPage: vi.fn(() => ({ drawImage: vi.fn() })),
      save: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
    } as never);

    render(<PdfCompressorTool language="en" />);
    fireEvent.change(screen.getByLabelText("PDF file"), {
      target: {
        files: [new File(["pdf"], "sample.pdf", { type: "application/pdf" })],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Compress PDF" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(renderTask.cancel).toHaveBeenCalledOnce();
    expect(
      await screen.findByText("Compression cancelled."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Original:/)).toBeNull();
  });

  it("rejects files above the local input-size limit before compression", () => {
    const file = new File(["small fixture"], "large.pdf", {
      type: "application/pdf",
    });
    Object.defineProperty(file, "size", { value: 30 * 1024 * 1024 + 1 });
    render(<PdfCompressorTool language="en" />);

    fireEvent.change(screen.getByLabelText("PDF file"), {
      target: { files: [file] },
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The PDF exceeds the 30 MiB limit.",
    );
    expect(pdfJsMocks.getDocument).not.toHaveBeenCalled();
  });
});
