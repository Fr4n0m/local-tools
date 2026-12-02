import { parse, type ParseError } from "jsonc-parser";

type JsonFormatSuccess = { ok: true; value: string };
type JsonFormatError = {
  ok: false;
  error: {
    message: string;
    position: number | null;
    line: number | null;
    column: number | null;
  };
};

type JsonRepairSuccess = { ok: true; value: string };
type JsonRepairError = JsonFormatError;

type JsonPathResult =
  | { ok: true; value: string }
  | {
      ok: false;
      reason:
        | "missing"
        | "invalid-path"
        | "path-too-long"
        | "path-result-too-large"
        | JsonInputIssue;
    };

export type JsonFormatOptions = {
  minify?: boolean;
  sortKeys?: boolean;
};

export const MAX_JSON_INPUT_BYTES = 1024 * 1024;
export const MAX_JSON_OUTPUT_CHARS = 2 * 1024 * 1024;
export const MAX_JSON_DEPTH = 128;
export const MAX_JSON_COMPLEXITY = 40_000;
export const MAX_JSON_PATH_LENGTH = 2048;
export const MAX_JSON_PATH_RESULT_CHARS = 250_000;

type JsonInputIssue =
  | "input-too-large"
  | "input-too-deep"
  | "input-too-complex"
  | "input-invalid-structure"
  | "output-too-large";

function inspectJsonInput(
  input: string,
  allowComments = false,
): JsonInputIssue | null {
  if (input.length > MAX_JSON_INPUT_BYTES) return "input-too-large";
  if (new TextEncoder().encode(input).byteLength > MAX_JSON_INPUT_BYTES) {
    return "input-too-large";
  }

  const delimiters: string[] = [];
  let complexity = 0;
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    const nextCharacter = input[index + 1];

    if (inLineComment) {
      if (character === "\n" || character === "\r") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (character === "*" && nextCharacter === "/") {
        inBlockComment = false;
        index += 1;
      }
      continue;
    }

    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') {
        inString = false;
        complexity += 1;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
      continue;
    }
    if (allowComments && character === "/" && nextCharacter === "/") {
      inLineComment = true;
      index += 1;
      continue;
    }
    if (allowComments && character === "/" && nextCharacter === "*") {
      inBlockComment = true;
      index += 1;
      continue;
    }
    if (character === "{" || character === "[") {
      delimiters.push(character === "{" ? "}" : "]");
      complexity += 1;
    } else if (character === "}" || character === "]") {
      if (delimiters.pop() !== character) return "input-invalid-structure";
    } else if (character === ",") {
      complexity += 1;
    }

    if (delimiters.length > MAX_JSON_DEPTH) return "input-too-deep";
    if (complexity > MAX_JSON_COMPLEXITY) return "input-too-complex";
  }

  if (delimiters.length > 0) return "input-invalid-structure";
  return null;
}

function jsonIssueError(issue: JsonInputIssue): JsonFormatError {
  return {
    ok: false,
    error: { message: issue, position: null, line: null, column: null },
  };
}

function stringifyJsonValue(
  value: unknown,
  options: JsonFormatOptions,
): JsonFormatSuccess | JsonFormatError {
  const serialized = JSON.stringify(value, null, options.minify ? 0 : 2);
  if (serialized === undefined) {
    return {
      ok: false,
      error: {
        message: "serialization-failed",
        position: null,
        line: null,
        column: null,
      },
    };
  }
  if (serialized.length > MAX_JSON_OUTPUT_CHARS) {
    return jsonIssueError("output-too-large");
  }
  return { ok: true, value: serialized };
}

function parseJsonLike(input: string): unknown {
  const errors: ParseError[] = [];
  const value = parse(input, errors, {
    allowEmptyContent: false,
    allowTrailingComma: true,
    disallowComments: false,
  });
  if (errors.length > 0) {
    throw new Error("Invalid JSON syntax");
  }
  return value;
}

function parseErrorPosition(message: string): {
  position: number | null;
  line: number | null;
  column: number | null;
} {
  const positionMatch = message.match(/position\s+(\d+)/i);
  if (positionMatch) {
    const value = Number(positionMatch[1]);
    return {
      position: Number.isFinite(value) ? value : null,
      line: null,
      column: null,
    };
  }

  const lineColumnMatch = message.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lineColumnMatch) {
    const line = Number(lineColumnMatch[1]);
    const column = Number(lineColumnMatch[2]);
    return {
      position: null,
      line: Number.isFinite(line) ? line : null,
      column: Number.isFinite(column) ? column : null,
    };
  }

  return { position: null, line: null, column: null };
}

function parsePositionFromJsonc(input: string): number | null {
  const errors: ParseError[] = [];
  parse(input, errors, {
    allowEmptyContent: false,
    allowTrailingComma: false,
    disallowComments: true,
  });

  if (errors.length === 0) {
    return null;
  }

  return errors[0].offset;
}

function positionToLineColumn(input: string, position: number | null) {
  if (position === null || position < 0) {
    return { line: null, column: null };
  }
  const safePosition = Math.min(position, input.length);
  const before = input.slice(0, safePosition);
  const lines = before.split("\n");
  const line = lines.length;
  const column = lines[lines.length - 1].length + 1;
  return { line, column };
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
    );

    return Object.fromEntries(
      entries.map(([key, entryValue]) => [key, sortJsonValue(entryValue)]),
    );
  }

  return value;
}

export function formatJson(
  input: string,
  options: JsonFormatOptions = {},
): JsonFormatSuccess | JsonFormatError {
  const inputIssue = inspectJsonInput(input);
  if (inputIssue) return jsonIssueError(inputIssue);

  try {
    const parsed = JSON.parse(input);
    const value = options.sortKeys ? sortJsonValue(parsed) : parsed;
    return stringifyJsonValue(value, options);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid JSON syntax";
    const parsed = parseErrorPosition(message);
    const position = parsed.position ?? parsePositionFromJsonc(input);
    const computedLineColumn = positionToLineColumn(input, position);
    const line = parsed.line ?? computedLineColumn.line;
    const column = parsed.column ?? computedLineColumn.column;

    return {
      ok: false,
      error: {
        message,
        position,
        line,
        column,
      },
    };
  }
}

export function repairJson(
  input: string,
  options: JsonFormatOptions = {},
): JsonRepairSuccess | JsonRepairError {
  const inputIssue = inspectJsonInput(input, true);
  if (inputIssue) return jsonIssueError(inputIssue);

  try {
    const parsed = parseJsonLike(input);
    const value = options.sortKeys ? sortJsonValue(parsed) : parsed;
    return stringifyJsonValue(value, options);
  } catch {
    return formatJson(input, options);
  }
}

function splitJsonPath(path: string): string[] {
  if (path.length > MAX_JSON_PATH_LENGTH) return [];

  const normalizedPath = path.trim();
  let index = normalizedPath.startsWith("$") ? 1 : 0;
  if (normalizedPath[index] === ".") index += 1;

  const segments: string[] = [];
  while (index < normalizedPath.length) {
    if (normalizedPath[index] === ".") {
      index += 1;
      continue;
    }

    if (normalizedPath[index] === "[") {
      index += 1;
      const quote = normalizedPath[index];
      if (quote === "'" || quote === '"') {
        index += 1;
        let key = "";
        let closed = false;
        while (index < normalizedPath.length) {
          const character = normalizedPath[index];
          index += 1;
          if (character === quote) {
            closed = true;
            break;
          }
          if (character !== "\\") {
            key += character;
            continue;
          }

          if (index >= normalizedPath.length) return [];
          const escaped = normalizedPath[index];
          index += 1;
          const escapeMap: Record<string, string> = {
            '"': '"',
            "'": "'",
            "\\": "\\",
            "/": "/",
            b: "\b",
            f: "\f",
            n: "\n",
            r: "\r",
            t: "\t",
          };
          if (escaped === "u") {
            const codePoint = normalizedPath.slice(index, index + 4);
            if (!/^[\da-f]{4}$/i.test(codePoint)) return [];
            key += String.fromCharCode(Number.parseInt(codePoint, 16));
            index += 4;
          } else if (Object.prototype.hasOwnProperty.call(escapeMap, escaped)) {
            key += escapeMap[escaped];
          } else {
            return [];
          }
        }

        if (!closed || normalizedPath[index] !== "]") return [];
        index += 1;
        segments.push(key);
        continue;
      }

      const start = index;
      while (/[\d]/.test(normalizedPath[index] ?? "")) index += 1;
      if (start === index || normalizedPath[index] !== "]") return [];
      segments.push(normalizedPath.slice(start, index));
      index += 1;
      continue;
    }

    const start = index;
    while (
      index < normalizedPath.length &&
      normalizedPath[index] !== "." &&
      normalizedPath[index] !== "["
    ) {
      index += 1;
    }
    const property = normalizedPath.slice(start, index).trim();
    if (!property) return [];
    segments.push(property);
  }

  return segments;
}

export function resolveJsonPath(input: string, path: string): JsonPathResult {
  const inputIssue = inspectJsonInput(input);
  if (inputIssue) return { ok: false, reason: inputIssue };
  if (path.length > MAX_JSON_PATH_LENGTH)
    return { ok: false, reason: "path-too-long" };
  const segments = splitJsonPath(path);
  if (segments.length === 0) {
    return { ok: false, reason: "invalid-path" };
  }

  try {
    let current: unknown = JSON.parse(input);
    for (const segment of segments) {
      if (Array.isArray(current)) {
        const index = Number(segment);
        if (!Number.isInteger(index) || index < 0 || index >= current.length) {
          return { ok: false, reason: "missing" };
        }
        current = current[index];
        continue;
      }

      if (!current || typeof current !== "object") {
        return { ok: false, reason: "missing" };
      }

      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        return { ok: false, reason: "missing" };
      }

      current = (current as Record<string, unknown>)[segment];
    }

    const value =
      typeof current === "string" ? current : JSON.stringify(current);
    if (value.length > MAX_JSON_PATH_RESULT_CHARS) {
      return { ok: false, reason: "path-result-too-large" };
    }
    return { ok: true, value };
  } catch {
    return { ok: false, reason: "missing" };
  }
}
