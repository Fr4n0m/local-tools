import { z } from "zod";

const filenameSchema = z.string().trim().max(180).catch("image");
const MAX_SVG_BYTES = 1024 * 1024;
const MAX_XML_NODES = 20_000;
const MAX_XML_DEPTH = 128;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const EDITOR_NAMESPACE_URIS = new Set([
  "http://www.inkscape.org/namespaces/inkscape",
  "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  "http://purl.org/dc/elements/1.1/",
  "http://creativecommons.org/ns#",
]);
const EDITOR_XMLNS_ATTRIBUTE = /^xmlns:(inkscape|sodipodi|rdf|dc|cc)$/i;
const ALLOWED_STYLE_PROPERTIES = new Set([
  "alignment-baseline",
  "clip-path",
  "clip-rule",
  "color",
  "direction",
  "display",
  "dominant-baseline",
  "fill",
  "fill-opacity",
  "fill-rule",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "marker-end",
  "marker-mid",
  "marker-start",
  "mask",
  "opacity",
  "overflow",
  "paint-order",
  "shape-rendering",
  "stop-color",
  "stop-opacity",
  "stroke",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "text-anchor",
  "text-decoration",
  "vector-effect",
  "visibility",
  "white-space",
  "writing-mode",
]);

const allowedElements = new Set([
  "svg",
  "g",
  "defs",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "title",
  "desc",
  "linearGradient",
  "radialGradient",
  "stop",
  "clipPath",
  "mask",
  "symbol",
  "use",
]);

const allowedAttributes = new Set([
  "id",
  "class",
  "xmlns",
  "xmlns:xlink",
  "viewBox",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "x2",
  "y1",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "d",
  "points",
  "transform",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "clip-path",
  "clip-rule",
  "mask",
  "marker-start",
  "marker-mid",
  "marker-end",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "alignment-baseline",
  "letter-spacing",
  "word-spacing",
  "textLength",
  "lengthAdjust",
  "gradientUnits",
  "gradientTransform",
  "spreadMethod",
  "fx",
  "fy",
  "fr",
  "offset",
  "stop-color",
  "stop-opacity",
  "clipPathUnits",
  "maskUnits",
  "maskContentUnits",
  "preserveAspectRatio",
  "vector-effect",
  "shape-rendering",
  "paint-order",
  "color",
  "direction",
  "writing-mode",
  "unicode-bidi",
  "href",
  "xlink:href",
  "style",
]);

function isLocalReference(value: string): boolean {
  return /^#[\p{ID_Continue}.:-]+$/u.test(value.trim());
}

function hasOnlyLocalCssUrls(value: string): boolean {
  // Disallow CSS escapes/comments so a hidden `url(...)` cannot evade this check.
  if (value.includes("\\") || value.includes("/*") || value.includes("*/")) {
    return false;
  }
  const withoutLocalUrls = value.replace(
    /url\(\s*(['"]?)#[\p{ID_Continue}.:-]+\1\s*\)/giu,
    "",
  );
  return !/url\s*\(/i.test(withoutLocalUrls);
}

function isEditorOnlyAttribute(attribute: Attr): boolean {
  return (
    EDITOR_NAMESPACE_URIS.has(attribute.namespaceURI ?? "") ||
    EDITOR_XMLNS_ATTRIBUTE.test(attribute.name)
  );
}

function sanitizeInlineStyle(element: Element, value: string): string | null {
  const styleElement = element.ownerDocument.createElementNS(
    SVG_NAMESPACE,
    "svg",
  ) as SVGElement;
  styleElement.setAttribute("style", value);
  const parsedStyle = styleElement.style;
  const sanitizedStyle = element.ownerDocument.createElementNS(
    SVG_NAMESPACE,
    "svg",
  ) as SVGElement;

  for (let index = 0; index < parsedStyle.length; index += 1) {
    const property = parsedStyle.item(index).toLowerCase();
    if (!ALLOWED_STYLE_PROPERTIES.has(property)) continue;
    const propertyValue = parsedStyle.getPropertyValue(property).trim();
    if (
      parsedStyle.getPropertyPriority(property) ||
      !hasOnlyLocalCssUrls(propertyValue)
    ) {
      return null;
    }
    sanitizedStyle.style.setProperty(property, propertyValue);
  }

  return sanitizedStyle.getAttribute("style") ?? "";
}

function sanitizeElement(
  element: Element,
  context: {
    budget: { nodes: number };
    elements: Element[];
    ids: Map<string, Element>;
    references: Array<{ source: Element; targetId: string }>;
    treeEdges: Array<{ parent: Element; child: Element }>;
  },
  depth: number,
): boolean {
  context.budget.nodes += 1 + element.attributes.length;
  if (
    context.budget.nodes > MAX_XML_NODES ||
    depth > MAX_XML_DEPTH ||
    (element.namespaceURI !== SVG_NAMESPACE && element.namespaceURI !== null) ||
    !allowedElements.has(element.localName)
  ) {
    return false;
  }
  context.elements.push(element);

  for (const attribute of Array.from(element.attributes)) {
    if (isEditorOnlyAttribute(attribute)) {
      element.removeAttributeNode(attribute);
      continue;
    }
    const name = attribute.name;
    let value = attribute.value;
    if (!allowedAttributes.has(name)) return false;

    if (name === "style") {
      const sanitizedStyle = sanitizeInlineStyle(element, value);
      if (sanitizedStyle === null) return false;
      if (!sanitizedStyle) {
        element.removeAttributeNode(attribute);
        continue;
      }
      element.setAttribute("style", sanitizedStyle);
      value = sanitizedStyle;
    }

    if (name === "xmlns" && value !== SVG_NAMESPACE) return false;
    if (name === "xmlns:xlink" && value !== "http://www.w3.org/1999/xlink")
      return false;
    if (name === "id") {
      if (!value || context.ids.has(value)) return false;
      context.ids.set(value, element);
    }
    if (name === "href" || name === "xlink:href") {
      if (!isLocalReference(value)) return false;
      context.references.push({
        source: element,
        targetId: value.trim().slice(1),
      });
    }
    if (!hasOnlyLocalCssUrls(value)) return false;
    for (const match of value.matchAll(
      /url\(\s*(['"]?)#([\p{ID_Continue}.:-]+)\1\s*\)/giu,
    )) {
      context.references.push({ source: element, targetId: match[2] });
    }
  }

  for (const child of Array.from(element.childNodes)) {
    context.budget.nodes += 1;
    if (context.budget.nodes > MAX_XML_NODES) return false;
    if (child.nodeType === Node.ELEMENT_NODE) {
      const childElement = child as Element;
      if (
        childElement.localName === "metadata" ||
        childElement.localName === "namedview"
      ) {
        element.removeChild(childElement);
        continue;
      }
      context.treeEdges.push({ parent: element, child: childElement });
      if (!sanitizeElement(childElement, context, depth + 1)) return false;
    } else if (
      child.nodeType !== Node.TEXT_NODE &&
      child.nodeType !== Node.CDATA_SECTION_NODE &&
      child.nodeType !== Node.COMMENT_NODE
    ) {
      return false;
    }
  }

  return true;
}

function hasValidAcyclicReferences(context: {
  elements: Element[];
  ids: Map<string, Element>;
  references: Array<{ source: Element; targetId: string }>;
  treeEdges: Array<{ parent: Element; child: Element }>;
}): boolean {
  const edges = new Map<Element, Element[]>();
  for (const relation of context.treeEdges) {
    const children = edges.get(relation.parent) ?? [];
    children.push(relation.child);
    edges.set(relation.parent, children);
  }
  for (const reference of context.references) {
    const target = context.ids.get(reference.targetId);
    if (!target) return false;
    const targets = edges.get(reference.source) ?? [];
    targets.push(target);
    edges.set(reference.source, targets);
  }

  const state = new Map<Element, 1 | 2>();
  for (const start of context.elements) {
    if (state.get(start) === 2) continue;
    const stack: Array<{ element: Element; exiting: boolean }> = [
      { element: start, exiting: false },
    ];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current.exiting) {
        state.set(current.element, 2);
        continue;
      }
      const currentState = state.get(current.element);
      if (currentState === 1) return false;
      if (currentState === 2) continue;

      state.set(current.element, 1);
      stack.push({ element: current.element, exiting: true });
      for (const target of edges.get(current.element) ?? []) {
        if (state.get(target) === 1) return false;
        if (state.get(target) !== 2)
          stack.push({ element: target, exiting: false });
      }
    }
  }
  return true;
}

function sanitizeSvg(input: string): string | null {
  const source = input.trim();
  if (
    !source ||
    source.length > MAX_SVG_BYTES ||
    typeof DOMParser === "undefined" ||
    typeof XMLSerializer === "undefined" ||
    /<!\s*(doctype|entity)\b/i.test(source)
  )
    return null;

  const byteLength = new TextEncoder().encode(source).byteLength;
  if (byteLength > MAX_SVG_BYTES) return null;

  let document: Document;
  try {
    document = new DOMParser().parseFromString(source, "image/svg+xml");
  } catch {
    return null;
  }
  try {
    if (document.querySelector("parsererror") || document.doctype) return null;
    const root = document.documentElement;
    const context = {
      budget: { nodes: 0 },
      elements: [] as Element[],
      ids: new Map<string, Element>(),
      references: [] as Array<{ source: Element; targetId: string }>,
      treeEdges: [] as Array<{ parent: Element; child: Element }>,
    };
    if (
      root.localName !== "svg" ||
      !sanitizeElement(root, context, 1) ||
      !hasValidAcyclicReferences(context)
    )
      return null;

    // Keep accepting legacy SVG fragments without xmlns, but normalize output to SVG XML.
    if (!root.hasAttribute("xmlns")) root.setAttribute("xmlns", SVG_NAMESPACE);

    // Permit harmless comments around the root; reject other top-level nodes.
    for (const child of Array.from(document.childNodes)) {
      if (child === root) continue;
      if (child.nodeType === Node.TEXT_NODE && !child.textContent?.trim())
        continue;
      if (child.nodeType === Node.COMMENT_NODE) continue;
      return null;
    }

    return new XMLSerializer().serializeToString(root);
  } catch {
    return null;
  }
}

export function normalizeSvgContent(input: string): string {
  return sanitizeSvg(input) ?? "";
}

export function isSvgContentValid(input: string): boolean {
  return sanitizeSvg(input) !== null;
}

export function hasUnsupportedSvgImage(input: string): boolean {
  const source = input.trim();
  if (
    source.length > MAX_SVG_BYTES ||
    typeof DOMParser === "undefined" ||
    /<!\s*(doctype|entity)\b/i.test(source)
  ) {
    return false;
  }

  try {
    if (new TextEncoder().encode(source).byteLength > MAX_SVG_BYTES)
      return false;
    const document = new DOMParser().parseFromString(source, "image/svg+xml");
    const root = document.documentElement;
    if (
      document.querySelector("parsererror") ||
      root.localName !== "svg" ||
      (root.namespaceURI !== SVG_NAMESPACE && root.namespaceURI !== null)
    ) {
      return false;
    }

    const stack: Array<{ node: Node; depth: number }> = [
      { node: root, depth: 1 },
    ];
    let visitedNodes = 0;
    while (stack.length > 0) {
      const current = stack.pop()!;
      const element =
        current.node.nodeType === Node.ELEMENT_NODE
          ? (current.node as Element)
          : null;
      visitedNodes += 1 + (element?.attributes.length ?? 0);
      if (visitedNodes > MAX_XML_NODES || current.depth > MAX_XML_DEPTH) {
        return false;
      }
      if (
        element?.localName === "image" &&
        (element.namespaceURI === SVG_NAMESPACE ||
          element.namespaceURI === null)
      ) {
        return true;
      }
      for (const child of Array.from(current.node.childNodes)) {
        stack.push({ node: child, depth: current.depth + 1 });
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function toSvgDataUrl(svgContent: string): string {
  const safeSvg = sanitizeSvg(svgContent);
  return safeSvg
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safeSvg)}`
    : "";
}

export function toPngName(filename: string): string {
  const base = filenameSchema
    .parse(filename)
    .replace(/\.[^.]+$/, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/[. ]+$/g, "");
  return `${base || "image"}.png`;
}

export function toSvgName(filename: string): string {
  const base = filenameSchema
    .parse(filename)
    .replace(/\.[^.]+$/, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/[. ]+$/g, "");
  return `${base || "image"}.svg`;
}
