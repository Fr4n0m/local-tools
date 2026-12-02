import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { JsonFormatterTool } from "@/modules/json-formatter/presentation/components/json-formatter-tool";

describe("JsonFormatterTool", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("associates labels with all input fields, including compare mode", () => {
    render(<JsonFormatterTool language="en" />);

    expect(screen.getByRole("textbox", { name: "Input JSON" })).toBeVisible();
    expect(
      screen.getByRole("textbox", { name: "Fetch JSON from URL" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "JSON path" })).toBeVisible();

    fireEvent.click(
      screen.getByRole("switch", { name: "Enable compare mode" }),
    );

    expect(
      screen.getByRole("textbox", { name: "Compare against second JSON" }),
    ).toBeVisible();
  });

  it("formats input and clears derived output when a formatting option changes", () => {
    render(<JsonFormatterTool language="en" />);

    fireEvent.change(screen.getByRole("textbox", { name: "Input JSON" }), {
      target: { value: '{"name":"LocalTools","count":2}' },
    });
    fireEvent.click(screen.getByRole("button", { name: "Format JSON" }));

    expect(screen.getByRole("status")).toHaveTextContent("Valid JSON");
    const output =
      document.querySelector<HTMLTextAreaElement>("textarea[readonly]");
    expect(output?.value).toContain('"name": "LocalTools"');

    fireEvent.click(screen.getByRole("switch", { name: "Minify output" }));

    expect(output?.value).toBe("");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download" })).toBeDisabled();
  });

  it("announces the location of invalid JSON and does not expose stale output", () => {
    render(<JsonFormatterTool language="en" />);

    fireEvent.change(screen.getByRole("textbox", { name: "Input JSON" }), {
      target: { value: '{"name":}' },
    });
    fireEvent.click(screen.getByRole("button", { name: "Format JSON" }));

    expect(screen.getByRole("status")).toHaveTextContent(
      "Invalid JSON at line 1, column 9",
    );
    expect(
      document.querySelector<HTMLTextAreaElement>("textarea[readonly]")?.value,
    ).toBe("");
  });

  it("rejects non-HTTP URLs and embedded credentials before fetching", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<JsonFormatterTool language="en" />);

    fireEvent.change(
      screen.getByRole("textbox", { name: "Fetch JSON from URL" }),
      {
        target: { value: "javascript:alert(1)" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Fetch JSON" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a valid HTTP or HTTPS URL without embedded credentials.",
    );
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByRole("textbox", { name: "Fetch JSON from URL" }),
      {
        target: { value: "https://user:pass@example.com/data.json" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Fetch JSON" }));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects streamed response bytes beyond the one MiB cap", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024 + 1));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
    render(<JsonFormatterTool language="en" />);

    fireEvent.change(
      screen.getByRole("textbox", { name: "Fetch JSON from URL" }),
      {
        target: { value: "https://example.com/data.json" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Fetch JSON" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The response exceeds the 1 MiB limit.",
    );
    expect(screen.getByRole("textbox", { name: "Input JSON" })).toHaveValue("");
  });

  it("does not apply a response after editing the URL cancels its request", async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<JsonFormatterTool language="en" />);
    const urlInput = screen.getByRole("textbox", {
      name: "Fetch JSON from URL",
    });

    fireEvent.change(urlInput, {
      target: { value: "https://example.com/old.json" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fetch JSON" }));
    expect(
      await screen.findByRole("button", { name: "Cancel request" }),
    ).toBeVisible();

    fireEvent.change(urlInput, {
      target: { value: "https://example.com/new.json" },
    });
    await act(async () => {
      resolveFetch?.(new Response('{"stale":true}'));
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Fetch JSON" })).toBeEnabled(),
    );
    expect(screen.getByRole("textbox", { name: "Input JSON" })).toHaveValue("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
