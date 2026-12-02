import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/lib/download", () => ({
  downloadTextFile: vi.fn(),
}));

import { UuidGeneratorTool } from "@/modules/uuid-generator/presentation/components/uuid-generator-tool";
import { downloadTextFile } from "@/shared/lib/download";

function chooseOption(current: string, option: string) {
  fireEvent.click(screen.getByRole("button", { name: current }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

describe("UuidGeneratorTool output lifecycle", () => {
  beforeEach(() => {
    vi.mocked(downloadTextFile).mockClear();
  });

  it("keeps the generated UUID batch when only the display format changes", () => {
    render(<UuidGeneratorTool language="en" />);

    fireEvent.click(screen.getByRole("button", { name: "Generate UUIDs" }));
    expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
    const generated = (
      screen.getAllByRole("textbox").at(-1) as HTMLTextAreaElement
    ).value;
    expect(generated.split("\n")).toHaveLength(5);

    chooseOption("One UUID per line", "JSON");
    expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
    expect(
      JSON.parse(
        (screen.getAllByRole("textbox").at(-1) as HTMLTextAreaElement).value,
      ),
    ).toEqual(generated.split("\n"));

    chooseOption("JSON", "CSV");
    expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
    expect(
      (screen.getAllByRole("textbox").at(-1) as HTMLTextAreaElement).value,
    ).toContain(generated.split("\n")[0]);
  });

  it("invalidates the generated batch when UUID parameters change", () => {
    render(<UuidGeneratorTool language="en" />);

    fireEvent.click(screen.getByRole("button", { name: "Generate UUIDs" }));
    expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();

    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "3" },
    });
    expect(screen.getByRole("button", { name: "Copy" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Generate UUIDs" }));
    expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
    chooseOption("Version 4", "Version 7");
    expect(screen.getByRole("button", { name: "Copy" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Generate UUIDs" }));
    fireEvent.click(screen.getByRole("switch", { name: "Remove hyphens" }));
    expect(screen.getByRole("button", { name: "Copy" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Generate UUIDs" }));
    fireEvent.click(screen.getByRole("switch", { name: "Uppercase output" }));
    expect(screen.getByRole("button", { name: "Copy" })).toBeDisabled();
  });

  it.each([
    {
      format: "One UUID per line",
      downloadLabel: "Download TXT",
      file: "uuids.txt",
      mime: "text/plain;charset=utf-8",
    },
    {
      format: "JSON",
      downloadLabel: "Download JSON",
      file: "uuids.json",
      mime: "application/json;charset=utf-8",
    },
    {
      format: "CSV",
      downloadLabel: "Download CSV",
      file: "uuids.csv",
      mime: "text/csv;charset=utf-8",
    },
  ])(
    "downloads $format with a matching label, extension, and MIME type",
    ({ format, downloadLabel, file, mime }) => {
      render(<UuidGeneratorTool language="en" />);
      if (format !== "One UUID per line")
        chooseOption("One UUID per line", format);
      fireEvent.click(screen.getByRole("button", { name: "Generate UUIDs" }));

      fireEvent.click(screen.getByRole("button", { name: downloadLabel }));

      expect(downloadTextFile).toHaveBeenCalledTimes(1);
      expect(downloadTextFile).toHaveBeenCalledWith(
        expect.any(String),
        file,
        mime,
      );
    },
  );
});
