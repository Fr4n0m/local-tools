import { describe, expect, it } from "vitest";

import {
  hasUnsupportedSvgImage,
  isSvgContentValid,
  normalizeSvgContent,
  toPngName,
  toSvgDataUrl,
  toSvgName,
} from "@/modules/svg-to-file/domain/svg-file";

describe("svg-file helpers", () => {
  it("validates svg envelope", () => {
    expect(isSvgContentValid("<svg></svg>")).toBe(true);
    expect(isSvgContentValid("<div></div>")).toBe(false);
    expect(isSvgContentValid("<svg>")).toBe(false);
  });

  it("builds names with expected extension", () => {
    expect(toPngName("icon.svg")).toBe("icon.png");
    expect(toSvgName("icon.png")).toBe("icon.svg");
    expect(toPngName("   ")).toBe("image.png");
  });

  it("creates data url", () => {
    const result = toSvgDataUrl("<svg></svg>");
    expect(result.startsWith("data:image/svg+xml")).toBe(true);
  });

  it("preserves local references that use Unicode SVG ids", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="dégradé"><stop offset="0" stop-color="#000"/></linearGradient></defs><rect id="café" width="10" height="10" fill="url(#dégradé)"/><use href="#café"/></svg>`;

    expect(isSvgContentValid(svg)).toBe(true);
    expect(toSvgDataUrl(svg)).not.toBe("");
  });

  it("rejects active SVG content and refuses to create an export URL", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">unsafe</div></foreignObject></svg>`;

    expect(isSvgContentValid(svg)).toBe(false);
    expect(normalizeSvgContent(svg)).toBe("");
    expect(toSvgDataUrl(svg)).toBe("");
  });

  it.each([
    `<svg xmlns="http://www.w3.org/2000/svg"><use href="https://attacker.example/icon.svg#shape"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="url(https://attacker.example/paint.svg#paint)"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill: url(https://attacker.example/paint.svg#paint)"/></svg>`,
  ])("rejects external SVG references: %s", (svg) => {
    expect(isSvgContentValid(svg)).toBe(false);
    expect(toSvgDataUrl(svg)).toBe("");
  });

  it("reports raster images separately and keeps safe local SVG exportable", () => {
    const withImage = `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,AAAA"/></svg>`;
    const safeSvg = `<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="paint"><stop offset="0" stop-color="#000"/></linearGradient></defs><rect width="10" height="10" fill="url(#paint)"/></svg>`;

    expect(hasUnsupportedSvgImage(withImage)).toBe(true);
    expect(isSvgContentValid(withImage)).toBe(false);
    expect(hasUnsupportedSvgImage(safeSvg)).toBe(false);
    expect(isSvgContentValid(safeSvg)).toBe(true);
    expect(normalizeSvgContent(safeSvg)).toContain('id="paint"');
    expect(toSvgDataUrl(safeSvg)).not.toBe("");
  });

  it("sanitizes filesystem-invalid characters from exported names", () => {
    expect(toSvgName('logo<>:"/\\|?*.svg')).toBe("logo---------.svg");
    expect(toPngName("....png")).toBe("image.png");
  });
});
