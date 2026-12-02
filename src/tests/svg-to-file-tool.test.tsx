import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SvgToFileTool } from "@/modules/svg-to-file/presentation/components/svg-to-file-tool";
import { downloadBlob, downloadTextFile } from "@/shared/lib/download";

vi.mock("@/shared/lib/download", () => ({
  downloadBlob: vi.fn(),
  downloadTextFile: vi.fn(),
}));

function svgFile(name: string, contents: string, size?: number) {
  const file = new File([contents], name, { type: "image/svg+xml" });
  Object.defineProperty(file, "text", {
    configurable: true,
    value: async () => contents,
  });
  if (size !== undefined) {
    Object.defineProperty(file, "size", { value: size });
  }
  return file;
}

describe("SvgToFileTool safety and import flow", () => {
  it("rejects pasted active SVG and disables exports", () => {
    render(<SvgToFileTool language="en" />);
    fireEvent.change(screen.getByRole("textbox", { name: "SVG source" }), {
      target: {
        value:
          '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>',
      },
    });

    expect(
      screen.getByText(
        "SVG is malformed or contains unsupported or unsafe content.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download SVG" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Download PNG" })).toBeDisabled();
    expect(
      screen.queryByRole("img", { name: "Preview" }),
    ).not.toBeInTheDocument();
    expect(downloadTextFile).not.toHaveBeenCalled();
  });

  it("imports a local SVG and replaces the preview with sanitized content", async () => {
    render(<SvgToFileTool language="en" />);
    const file = svgFile(
      "imported.svg",
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#000"/></svg>',
    );
    fireEvent.change(screen.getByLabelText("Import SVG file"), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(screen.getByRole("img", { name: "Preview" })).toHaveAttribute(
        "src",
        expect.stringContaining("data:image/svg+xml"),
      );
    });
    expect(screen.getByLabelText("File name")).toHaveValue("imported");
  });

  it("rejects imported SVGs above one mebibyte", async () => {
    render(<SvgToFileTool language="en" />);
    const file = svgFile("large.svg", "<svg/>", 1024 * 1024 + 1);
    fireEvent.change(screen.getByLabelText("Import SVG file"), {
      target: { files: [file] },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The SVG file exceeds the 1 MiB limit.",
    );
  });

  it("keeps newer pasted SVG text when an older file read completes late", async () => {
    render(<SvgToFileTool language="en" />);
    let resolveRead: ((value: string) => void) | undefined;
    const pendingRead = new Promise<string>((resolve) => {
      resolveRead = resolve;
    });
    const file = svgFile("stale-import.svg", "");
    Object.defineProperty(file, "text", { value: () => pendingRead });
    fireEvent.change(screen.getByLabelText("Import SVG file"), {
      target: { files: [file] },
    });

    const textarea = screen.getByRole("textbox", { name: "SVG source" });
    const newerSvg =
      '<svg xmlns="http://www.w3.org/2000/svg"><circle r="8"/></svg>';
    fireEvent.change(textarea, { target: { value: newerSvg } });

    await act(async () => {
      resolveRead?.('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');
      await pendingRead;
    });

    expect(textarea).toHaveValue(newerSvg);
    expect(screen.getByLabelText("File name")).toHaveValue(
      "localtools-graphic",
    );
  });

  it("prevents PNG export above the twelve-megapixel cap", () => {
    render(<SvgToFileTool language="en" />);
    fireEvent.change(screen.getByLabelText("Width (px)"), {
      target: { value: "4000" },
    });
    fireEvent.change(screen.getByLabelText("Height (px)"), {
      target: { value: "4000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Download PNG" }));

    expect(
      screen.getByText(
        "PNG export is limited to 12 megapixels. Reduce the dimensions and try again.",
      ),
    ).toBeInTheDocument();
    expect(downloadBlob).not.toHaveBeenCalled();
  });
});
