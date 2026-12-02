"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { formatJsonUseCase } from "@/modules/json-formatter/application/format-json-use-case";
import {
  MAX_JSON_DEPTH,
  MAX_JSON_INPUT_BYTES,
  MAX_JSON_COMPLEXITY,
  MAX_JSON_OUTPUT_CHARS,
  MAX_JSON_PATH_LENGTH,
  repairJson,
  resolveJsonPath,
} from "@/modules/json-formatter/domain/format-json";
import en from "@/modules/json-formatter/presentation/i18n/en.json";
import es from "@/modules/json-formatter/presentation/i18n/es.json";
import { copyTextToClipboard } from "@/shared/lib/clipboard";
import { downloadTextFile } from "@/shared/lib/download";
import { ToolActions } from "@/shared/presentation/components/tool-actions";
import {
  ToolField,
  ToolInput,
  ToolOutputBlock,
  ToolSection,
  ToolTextarea,
  ToolSwitch,
  ToolToggleField,
} from "@/shared/presentation/components/tool-form";
import type { Language } from "@/shared/presentation/i18n";
import { sharedMessages } from "@/shared/presentation/i18n";

type Props = { language: Language };
const MAX_TREE_LINES = 10_000;
const MAX_DERIVED_TEXT_LENGTH = 250_000;
const MAX_DIFF_WORK = 10_000;
const MAX_DIFF_PATHS = 5_000;
const MAX_FETCH_URL_LENGTH = MAX_JSON_PATH_LENGTH;
const MAX_FETCH_DURATION_MS = 15_000;

type JsonDiff = { paths: string[]; truncated: boolean };

function boundedPath(path: string): string {
  return path.length > MAX_JSON_PATH_LENGTH
    ? `${path.slice(0, MAX_JSON_PATH_LENGTH - 3)}...`
    : path;
}

function buildTreeLines(value: unknown, truncatedLabel: string): string {
  const lines: string[] = [];
  const stack: Array<{ value: unknown; path: string }> = [{ value, path: "$" }];
  let textLength = 0;
  let scheduled = 1;
  let truncated = false;

  while (stack.length > 0 && !truncated) {
    const current = stack.pop()!;
    let line: string;
    if (Array.isArray(current.value)) {
      line = `${current.path} []`;
      for (let index = current.value.length - 1; index >= 0; index -= 1) {
        if (scheduled >= MAX_TREE_LINES) {
          truncated = true;
          break;
        }
        scheduled += 1;
        stack.push({
          value: current.value[index],
          path: boundedPath(`${current.path}[${index}]`),
        });
      }
    } else if (current.value && typeof current.value === "object") {
      line = `${current.path} {}`;
      const entries = Object.entries(current.value as Record<string, unknown>);
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        if (scheduled >= MAX_TREE_LINES) {
          truncated = true;
          break;
        }
        scheduled += 1;
        const [key, entryValue] = entries[index];
        stack.push({
          value: entryValue,
          path: boundedPath(`${current.path}.${key}`),
        });
      }
    } else {
      line = `${current.path}: ${String(current.value)}`;
    }

    if (
      lines.length >= MAX_TREE_LINES ||
      textLength + line.length > MAX_DERIVED_TEXT_LENGTH
    ) {
      truncated = true;
      break;
    }
    lines.push(line);
    textLength += line.length + 1;
  }

  if (truncated) lines.push(truncatedLabel);
  return lines.join("\n");
}

function diffJsonValues(left: unknown, right: unknown): JsonDiff {
  const paths: string[] = [];
  const stack: Array<{ left: unknown; right: unknown; path: string }> = [
    { left, right, path: "$" },
  ];
  let visited = 0;
  let scheduled = 1;
  let textLength = 0;
  let truncated = false;

  while (stack.length > 0 && !truncated) {
    if (visited >= MAX_DIFF_WORK || paths.length >= MAX_DIFF_PATHS) {
      truncated = true;
      break;
    }
    visited += 1;
    const current = stack.pop()!;
    const leftValue = current.left;
    const rightValue = current.right;
    if (Object.is(leftValue, rightValue)) continue;

    if (Array.isArray(leftValue) && Array.isArray(rightValue)) {
      const size = Math.max(leftValue.length, rightValue.length);
      for (let index = size - 1; index >= 0; index -= 1) {
        if (scheduled >= MAX_DIFF_WORK) {
          truncated = true;
          break;
        }
        scheduled += 1;
        stack.push({
          left: leftValue[index],
          right: rightValue[index],
          path: boundedPath(`${current.path}[${index}]`),
        });
      }
      continue;
    }

    if (
      leftValue &&
      typeof leftValue === "object" &&
      rightValue &&
      typeof rightValue === "object" &&
      !Array.isArray(leftValue) &&
      !Array.isArray(rightValue)
    ) {
      const leftObject = leftValue as Record<string, unknown>;
      const rightObject = rightValue as Record<string, unknown>;
      const keys = new Set([
        ...Object.keys(leftObject),
        ...Object.keys(rightObject),
      ]);
      for (const key of Array.from(keys).reverse()) {
        if (scheduled >= MAX_DIFF_WORK) {
          truncated = true;
          break;
        }
        scheduled += 1;
        stack.push({
          left: leftObject[key],
          right: rightObject[key],
          path: boundedPath(`${current.path}.${key}`),
        });
      }
      continue;
    }

    const path = boundedPath(current.path);
    if (textLength + path.length + 1 > MAX_DERIVED_TEXT_LENGTH) {
      truncated = true;
      break;
    }
    paths.push(path);
    textLength += path.length + 1;
  }

  return { paths, truncated };
}

export function JsonFormatterTool({ language }: Props) {
  const text = useMemo(() => (language === "es" ? es : en), [language]);
  const sharedText = sharedMessages[language];
  const [input, setInput] = useState("");
  const [compareInput, setCompareInput] = useState("");
  const [pathInput, setPathInput] = useState("");
  const [urlInput, setUrlInput] = useState("");
  const [output, setOutput] = useState("");
  const [treeOutput, setTreeOutput] = useState("");
  const [compareOutput, setCompareOutput] = useState("");
  const [pathOutput, setPathOutput] = useState("");
  const [isValid, setIsValid] = useState<boolean | null>(null);
  const [errorText, setErrorText] = useState("");
  const [fetchMessage, setFetchMessage] = useState("");
  const [isFetching, setIsFetching] = useState(false);
  const [minify, setMinify] = useState(false);
  const [sortKeys, setSortKeys] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const fetchRun = useRef(0);
  const fetchController = useRef<AbortController | null>(null);
  const statusId = "json-formatter-status";

  const cancelFetch = () => {
    fetchRun.current += 1;
    fetchController.current?.abort();
    fetchController.current = null;
    setIsFetching(false);
  };

  useEffect(
    () => () => {
      fetchRun.current += 1;
      fetchController.current?.abort();
      fetchController.current = null;
    },
    [],
  );

  const formatErrorMessage = (message: string) => {
    if (message === "input-too-large") return text.inputTooLarge;
    if (message === "input-too-deep") return text.inputTooDeep;
    if (message === "input-too-complex") return text.inputTooComplex;
    if (message === "input-invalid-structure")
      return text.inputInvalidStructure;
    if (message === "output-too-large") {
      return text.outputTooLarge.replace(
        "{limit}",
        String(MAX_JSON_OUTPUT_CHARS.toLocaleString(language)),
      );
    }
    return text.invalidUnknown;
  };

  const limitsNotice = text.limitsNotice
    .replace("{size}", String(MAX_JSON_INPUT_BYTES / (1024 * 1024)))
    .replace("{depth}", String(MAX_JSON_DEPTH))
    .replace(
      "{complexity}",
      String(MAX_JSON_COMPLEXITY.toLocaleString(language)),
    )
    .replace(
      "{outputChars}",
      String(MAX_JSON_OUTPUT_CHARS.toLocaleString(language)),
    )
    .replace("{timeout}", String(MAX_FETCH_DURATION_MS / 1000));

  const clearDerivedResults = () => {
    setOutput("");
    setTreeOutput("");
    setCompareOutput("");
    setPathOutput("");
    setIsValid(null);
    setErrorText("");
    setFetchMessage("");
  };

  const applySuccess = (value: string) => {
    setOutput(value);
    setIsValid(true);
    setErrorText("");
    setPathOutput("");

    try {
      const parsed = JSON.parse(value);
      setTreeOutput(buildTreeLines(parsed, text.treeTruncated));

      if (compareMode && compareInput.trim().length > 0) {
        const compareResult = formatJsonUseCase(compareInput, {
          minify,
          sortKeys,
        });
        if (compareResult.ok) {
          const diff = diffJsonValues(parsed, JSON.parse(compareResult.value));
          setCompareOutput(
            diff.paths.length === 0 && !diff.truncated
              ? text.compareSame
              : [
                  diff.paths.length > 0
                    ? text.compareDifferent.replace(
                        "{count}",
                        String(diff.paths.length),
                      )
                    : "",
                  ...diff.paths,
                  ...(diff.truncated ? [text.compareTruncated] : []),
                ]
                  .filter(Boolean)
                  .join("\n"),
          );
        } else {
          setCompareOutput(formatErrorMessage(compareResult.error.message));
        }
      } else {
        setCompareOutput("");
      }
    } catch {
      setTreeOutput("");
      setCompareOutput("");
    }
  };

  const onFormat = () => {
    if (isFetching) cancelFetch();
    setFetchMessage("");
    const result = formatJsonUseCase(input, { minify, sortKeys });
    if (result.ok) {
      applySuccess(result.value);
      return;
    }
    setOutput("");
    setTreeOutput("");
    setCompareOutput("");
    setIsValid(false);
    if (
      [
        "input-too-large",
        "input-too-deep",
        "input-too-complex",
        "input-invalid-structure",
        "output-too-large",
      ].includes(result.error.message)
    ) {
      setErrorText(formatErrorMessage(result.error.message));
      return;
    }
    if (result.error.line !== null && result.error.column !== null) {
      setErrorText(
        text.invalidAt
          .replace("{line}", String(result.error.line))
          .replace("{column}", String(result.error.column)),
      );
      return;
    }
    setErrorText(text.invalidUnknown);
  };

  const onRepair = () => {
    if (isFetching) cancelFetch();
    setFetchMessage("");
    const result = repairJson(input, { minify, sortKeys });
    if (result.ok) {
      applySuccess(result.value);
      return;
    }
    setOutput("");
    setTreeOutput("");
    setCompareOutput("");
    setIsValid(false);
    setErrorText(formatErrorMessage(result.error.message));
  };

  const onInspectPath = () => {
    const result = resolveJsonPath(output || input, pathInput);
    if (result.ok) {
      setPathOutput(result.value);
      return;
    }
    setPathOutput(
      result.reason === "invalid-path"
        ? text.pathInvalid
        : result.reason === "path-too-long"
          ? text.pathTooLong
          : result.reason === "input-too-large"
            ? text.inputTooLarge
            : result.reason === "input-too-deep"
              ? text.inputTooDeep
              : result.reason === "input-too-complex"
                ? text.inputTooComplex
                : result.reason === "input-invalid-structure"
                  ? text.inputInvalidStructure
                  : result.reason === "path-result-too-large"
                    ? text.pathResultTooLarge
                    : text.pathMissing,
    );
  };

  const onFetch = async () => {
    const rawUrl = urlInput.trim();
    if (rawUrl.length > MAX_FETCH_URL_LENGTH) {
      setFetchMessage(text.fetchUrlTooLong);
      setIsValid(null);
      return;
    }

    let url: URL;
    try {
      url = new URL(rawUrl);
      if (
        (url.protocol !== "http:" && url.protocol !== "https:") ||
        !url.hostname ||
        url.username ||
        url.password
      ) {
        throw new Error("fetch-url-invalid");
      }
    } catch {
      setFetchMessage(text.fetchUrlInvalid);
      setIsValid(null);
      return;
    }

    fetchController.current?.abort();
    const run = ++fetchRun.current;
    const controller = new AbortController();
    fetchController.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, MAX_FETCH_DURATION_MS);
    setIsFetching(true);
    setErrorText("");
    setFetchMessage("");
    setIsValid(null);

    try {
      const response = await fetch(url.href, { signal: controller.signal });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new Error("fetch-http-error");
      }

      const contentLength = Number(response.headers.get("content-length"));
      if (
        Number.isFinite(contentLength) &&
        contentLength > MAX_JSON_INPUT_BYTES
      ) {
        void response.body?.cancel().catch(() => {});
        throw new Error("fetch-too-large");
      }
      if (!response.body) throw new Error("fetch-error");

      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          totalBytes += value.byteLength;
          if (totalBytes > MAX_JSON_INPUT_BYTES) {
            void reader.cancel().catch(() => {});
            throw new Error("fetch-too-large");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      if (run !== fetchRun.current) return;

      const payloadBytes = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        payloadBytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const payload = new TextDecoder().decode(payloadBytes);
      if (run !== fetchRun.current) return;
      setInput(payload);
      clearDerivedResults();
    } catch (error) {
      if (run !== fetchRun.current) return;
      const reason = error instanceof Error ? error.message : "";
      setFetchMessage(
        timedOut
          ? text.fetchTimeout
          : reason === "fetch-too-large"
            ? text.fetchTooLarge
            : reason === "fetch-http-error"
              ? text.fetchHttpError
              : text.fetchError,
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (fetchRun.current === run) {
        fetchController.current = null;
        setIsFetching(false);
      }
    }
  };

  return (
    <ToolSection title={text.title}>
      <ToolField htmlFor="json-formatter-input" label={text.input}>
        <ToolTextarea
          aria-describedby={statusId}
          aria-invalid={isValid === false}
          className="h-52"
          id="json-formatter-input"
          value={input}
          onChange={(event) => {
            if (isFetching) cancelFetch();
            setInput(event.target.value);
            clearDerivedResults();
          }}
        />
        <p className="text-xs text-muted-foreground">{limitsNotice}</p>
      </ToolField>
      <ToolField htmlFor="json-formatter-url" label={text.urlInput}>
        <ToolInput
          id="json-formatter-url"
          value={urlInput}
          onChange={(event) => {
            if (isFetching) cancelFetch();
            setUrlInput(event.target.value);
            setFetchMessage("");
          }}
        />
      </ToolField>
      {fetchMessage ? (
        <p className="text-sm text-destructive" role="alert">
          {fetchMessage}
        </p>
      ) : null}
      {compareMode ? (
        <ToolField htmlFor="json-formatter-compare" label={text.compareInput}>
          <ToolTextarea
            className="h-40"
            id="json-formatter-compare"
            value={compareInput}
            onChange={(event) => {
              setCompareInput(event.target.value);
              setCompareOutput("");
            }}
          />
        </ToolField>
      ) : null}
      <ToolField htmlFor="json-formatter-path" label={text.pathInput}>
        <ToolInput
          id="json-formatter-path"
          placeholder="$.items[0].name"
          value={pathInput}
          onChange={(event) => {
            setPathInput(event.target.value);
            setPathOutput("");
          }}
        />
      </ToolField>
      <ToolActions
        actions={[
          {
            label: text.format,
            onClick: onFormat,
            disabled: input.trim().length === 0,
          },
          {
            label: text.repair,
            onClick: onRepair,
            disabled: input.trim().length === 0,
          },
          {
            label: isFetching ? text.cancelFetch : text.fetch,
            onClick: () => {
              if (isFetching) cancelFetch();
              else void onFetch();
            },
            disabled: !isFetching && urlInput.trim().length === 0,
          },
          {
            label: text.inspectPath,
            onClick: onInspectPath,
            disabled:
              pathInput.trim().length === 0 ||
              (input.trim().length === 0 && output.trim().length === 0),
          },
          {
            label: sharedText.buttons.copy,
            onClick: () => {
              void copyTextToClipboard(output);
            },
            disabled: output.trim().length === 0,
          },
          {
            label: sharedText.buttons.download,
            onClick: () => {
              downloadTextFile(output, "formatted.json");
            },
            disabled: output.trim().length === 0,
          },
          {
            label: sharedText.buttons.clear,
            onClick: () => {
              cancelFetch();
              setInput("");
              setCompareInput("");
              setPathInput("");
              setUrlInput("");
              setOutput("");
              setTreeOutput("");
              setCompareOutput("");
              setPathOutput("");
              setIsValid(null);
              setErrorText("");
              setFetchMessage("");
              setMinify(false);
              setSortKeys(false);
              setCompareMode(false);
            },
            disabled:
              input.length === 0 &&
              compareInput.length === 0 &&
              pathInput.length === 0 &&
              urlInput.length === 0 &&
              output.length === 0 &&
              !isFetching &&
              !compareMode,
          },
        ]}
      />
      <div className="grid gap-3 md:grid-cols-3">
        <ToolToggleField label={text.minify}>
          <ToolSwitch
            checked={minify}
            onChange={(value) => {
              clearDerivedResults();
              setMinify(value);
            }}
          />
        </ToolToggleField>
        <ToolToggleField label={text.sortKeys}>
          <ToolSwitch
            checked={sortKeys}
            onChange={(value) => {
              clearDerivedResults();
              setSortKeys(value);
            }}
          />
        </ToolToggleField>
        <ToolToggleField label={text.compareMode}>
          <ToolSwitch
            checked={compareMode}
            onChange={(value) => {
              setCompareOutput("");
              setCompareMode(value);
            }}
          />
        </ToolToggleField>
      </div>
      {isValid !== null ? (
        <p className="text-sm" id={statusId} role="status" aria-live="polite">
          {isValid
            ? text.valid
            : `${text.invalid}${errorText ? `. ${errorText}` : ""}`}
        </p>
      ) : null}
      <ToolOutputBlock className="pt-1" label={text.output} value={output} />
      <ToolOutputBlock
        className="pt-1"
        label={text.treeOutput}
        value={treeOutput}
      />
      {compareMode ? (
        <ToolOutputBlock
          className="pt-1"
          label={text.compareOutput}
          value={compareOutput}
        />
      ) : null}
      {pathOutput ? (
        <ToolOutputBlock
          className="pt-1"
          label={text.pathOutput}
          value={pathOutput}
        />
      ) : null}
    </ToolSection>
  );
}
