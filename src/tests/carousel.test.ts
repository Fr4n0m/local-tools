import { describe, expect, it } from "vitest";

import {
  buildCarouselHtml,
  parseImageLines,
} from "@/modules/carousel-generator/domain/carousel";

describe("carousel domain", () => {
  it("parses valid http lines", () => {
    const urls = parseImageLines("https://a.com\ninvalid\nhttp://b.com");
    expect(urls).toEqual(["https://a.com/", "http://b.com/"]);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ftp://example.com/image.jpg",
    "https://user:password@example.com/image.jpg",
  ])("rejects unsafe image URL %s", (url) => {
    expect(parseImageLines(url)).toEqual([]);
  });

  it("normalizes markup-like URL text before inserting it into HTML", () => {
    const quote = String.fromCharCode(34);
    const attack = `https://example.com/${quote}><script>alert(1)</script>`;
    const html = buildCarouselHtml({
      imageUrls: [attack],
      autoplayMs: 3000,
      showDots: true,
    });

    expect(html).toContain(
      'src="https://example.com/%22%3E%3Cscript%3Ealert(1)%3C/script%3E"',
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("onerror=");
  });

  it("revalidates URLs supplied directly to the HTML builder", () => {
    const html = buildCarouselHtml({
      imageUrls: [
        "javascript:alert(1)",
        "data:image/svg+xml,<svg/onload=alert(1)>",
      ],
      autoplayMs: 3000,
      showDots: true,
    });

    expect(html).not.toContain('<img src="javascript:');
    expect(html).not.toContain('<img src="data:');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:image/svg+xml");
    expect(html).not.toContain("onload=");
  });

  it("builds html with slides", () => {
    const html = buildCarouselHtml({
      imageUrls: ["https://a.com/1.jpg", "https://a.com/2.jpg"],
      autoplayMs: 3000,
      showDots: true,
    });
    expect(html).toContain("lt-carousel");
    expect(html).toContain("Slide 1");
  });
});
