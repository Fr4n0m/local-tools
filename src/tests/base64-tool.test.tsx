import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Base64Tool } from "@/modules/base64-tool/presentation/components/base64-tool";

function chooseOption(current: string, option: string) {
  fireEvent.click(screen.getByRole("button", { name: current }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

describe("Base64Tool invalid output lifecycle", () => {
  it("clears a previous result and disables copy after invalid Base64URL", () => {
    render(<Base64Tool language="en" />);
    const input = screen.getAllByRole("textbox")[0];
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Encode" }));
    expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();

    chooseOption("Standard Base64", "Base64URL");
    fireEvent.change(input, { target: { value: "ab=" } });
    fireEvent.click(screen.getByRole("button", { name: "Decode" }));

    expect(screen.getByRole("button", { name: "Copy" })).toBeDisabled();
    expect(screen.getByText("Invalid Base64 input")).toBeInTheDocument();
  });

  it("reports malformed UTF-8 bytes as invalid instead of returning replacement text", () => {
    render(<Base64Tool language="en" />);
    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "/w==" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Decode" }));

    expect(screen.getByText("Invalid Base64 input")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeDisabled();
  });
});
