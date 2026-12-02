import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PdfToImagesTool } from "@/modules/pdf-to-images/presentation/components/pdf-to-images-tool";

const pdfJsMocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  GlobalWorkerOptions: { workerSrc: "mock-worker" },
}));

vi.mock("pdfjs-dist", () => pdfJsMocks);
vi.mock("@/shared/lib/download", () => ({ downloadBlob: vi.fn() }));
vi.mock("@/shared/lib/zip", () => ({ createZipBlob: vi.fn() }));

describe("PdfToImagesTool cancellation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value: vi.fn(() => ({})),
    });
  });

  it("cancels the active page render when the page selection changes", async () => {
    let resolveRender: (() => void) | undefined;
    const renderTask = {
      promise: new Promise<void>((resolve) => {
        resolveRender = resolve;
      }),
      cancel: vi.fn(),
    };
    const page = {
      getViewport: () => ({ width: 20, height: 30 }),
      render: vi.fn(() => renderTask),
      cleanup: vi.fn(),
    };
    pdfJsMocks.getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 2,
        getPage: vi.fn().mockResolvedValue(page),
      }),
      destroy: vi.fn().mockResolvedValue(undefined),
    });

    render(<PdfToImagesTool language="en" />);
    fireEvent.change(screen.getByLabelText("PDF file"), {
      target: {
        files: [new File(["pdf"], "sample.pdf", { type: "application/pdf" })],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Convert pages" }));
    await waitFor(() => expect(page.render).toHaveBeenCalledOnce());

    fireEvent.change(screen.getByLabelText("Pages to convert"), {
      target: { value: "2" },
    });

    expect(renderTask.cancel).toHaveBeenCalledOnce();
    resolveRender?.();
  });
});
