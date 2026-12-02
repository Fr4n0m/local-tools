"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";

import { base64UseCase } from "@/modules/base64-tool/application/base64-use-case";
import en from "@/modules/base64-tool/presentation/i18n/en.json";
import es from "@/modules/base64-tool/presentation/i18n/es.json";
import { copyTextToClipboard } from "@/shared/lib/clipboard";
import { downloadTextFile } from "@/shared/lib/download";
import { ToolActions } from "@/shared/presentation/components/tool-actions";
import {
  ToolField,
  ToolFileDrop,
  ToolOutputBlock,
  ToolSection,
  ToolInput,
  ToolSelect,
  ToolTextarea,
} from "@/shared/presentation/components/tool-form";
import type { Language } from "@/shared/presentation/i18n";
import { sharedMessages } from "@/shared/presentation/i18n";

type Props = { language: Language };

const MAX_FILES = 20;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_FILE_BYTES = 16 * 1024 * 1024;
const MAX_TEXT_INPUT_CHARS = 1024 * 1024;
const MAX_IMPORTED_BASE64_CHARS = Math.ceil((MAX_FILE_BYTES * 4) / 3) + 1024;
const MAX_INLINE_CHARS = 256 * 1024;

function readFileAsDataUrl(
  file: File,
  readers: Set<FileReader>,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const cleanup = () => readers.delete(reader);
    reader.onload = () => {
      cleanup();
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("invalid-file-result"));
    };
    reader.onerror = () => {
      cleanup();
      reject(reader.error ?? new Error("file-read-error"));
    };
    reader.onabort = () => {
      cleanup();
      reject(new Error("file-read-aborted"));
    };
    readers.add(reader);
    try {
      reader.readAsDataURL(file);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

function toBase64Url(base64: string): string {
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function Base64Tool({ language }: Props) {
  const text = useMemo(() => (language === "es" ? es : en), [language]);
  const sharedText = sharedMessages[language];
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [mode, setMode] = useState("standard");
  const [status, setStatus] = useState("");
  const [mimeType, setMimeType] = useState("text/plain");
  const [currentFileName, setCurrentFileName] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const fileReadRun = useRef(0);
  const activeReaders = useRef(new Set<FileReader>());
  const modeRef = useRef(mode);

  const cancelFileReads = () => {
    fileReadRun.current += 1;
    for (const reader of activeReaders.current) {
      if (reader.readyState === FileReader.LOADING) reader.abort();
    }
    activeReaders.current.clear();
    setIsReadingFiles(false);
  };

  useEffect(
    () => () => {
      fileReadRun.current += 1;
      for (const reader of activeReaders.current) {
        if (reader.readyState === FileReader.LOADING) reader.abort();
      }
      activeReaders.current.clear();
    },
    [],
  );

  const previewUrl = useMemo(() => {
    if (selectedFiles.length > 1 || output.length > MAX_INLINE_CHARS)
      return null;
    const dataResult = base64UseCase.parseDataUrl(output);
    if (dataResult.ok) {
      return dataResult.mimeType.startsWith("image/") ? output : null;
    }
    if (mode === "standard" || mode === "url") {
      const base64 =
        mode === "url" ? base64UseCase.normalizeUrl(output) : output;
      return mimeType.startsWith("image/")
        ? base64UseCase.toDataUrl(base64, mimeType)
        : null;
    }
    return null;
  }, [output, mode, mimeType, selectedFiles.length]);

  const encodeFiles = async (files: File[]) => {
    const oversizedFile = files.find((file) => file.size > MAX_FILE_BYTES);
    const totalBytes = files.reduce((total, file) => total + file.size, 0);
    if (files.length > MAX_FILES) {
      setStatus(text.tooManyFiles.replace("{limit}", String(MAX_FILES)));
      return;
    }
    if (oversizedFile) {
      setStatus(
        text.fileTooLarge
          .replace("{name}", oversizedFile.name)
          .replace("{limit}", String(MAX_FILE_BYTES / (1024 * 1024))),
      );
      return;
    }
    if (totalBytes > MAX_TOTAL_FILE_BYTES) {
      setStatus(
        text.totalTooLarge.replace(
          "{limit}",
          String(MAX_TOTAL_FILE_BYTES / (1024 * 1024)),
        ),
      );
      return;
    }

    cancelFileReads();
    const run = fileReadRun.current;
    setIsReadingFiles(true);
    setOutput("");
    setStatus(text.readingFiles.replace("{count}", String(files.length)));
    const encodedFiles: Array<{
      file: File;
      dataUrl: string;
      base64: string;
    }> = [];

    try {
      for (let index = 0; index < files.length; index += 1) {
        if (run !== fileReadRun.current) return;
        const file = files[index];
        const dataUrl = await readFileAsDataUrl(file, activeReaders.current);
        if (run !== fileReadRun.current) return;
        const parsed = base64UseCase.parseDataUrl(dataUrl);
        if (!parsed.ok && file.size > 0) {
          throw new Error("invalid-data-url");
        }
        encodedFiles.push({
          file,
          dataUrl,
          base64: parsed.ok ? parsed.base64 : "",
        });
        setStatus(
          text.readingProgress
            .replace("{current}", String(index + 1))
            .replace("{total}", String(files.length)),
        );
      }

      if (run !== fileReadRun.current) return;
      const currentMode = modeRef.current;
      const encoded = encodedFiles.map(({ file, dataUrl, base64 }) => {
        const payload =
          currentMode === "data-url"
            ? dataUrl
            : currentMode === "url"
              ? toBase64Url(base64)
              : base64;
        return files.length === 1
          ? payload
          : `--- ${file.name} ---\n${payload}`;
      });
      const nextOutput = encoded.join("\n\n");
      setOutput(nextOutput);
      setMimeType(files[0]?.type || "application/octet-stream");
      const first = encodedFiles[0];
      const singlePayload = first
        ? currentMode === "data-url"
          ? first.dataUrl
          : currentMode === "url"
            ? toBase64Url(first.base64)
            : first.base64
        : "";
      setInput(
        files.length === 1 && singlePayload.length <= MAX_INLINE_CHARS
          ? singlePayload
          : "",
      );
      setStatus(
        text.filesEncoded
          .replace("{count}", String(files.length))
          .replace("{bytes}", String(totalBytes))
          .replace("{characters}", String(nextOutput.length)),
      );
    } catch {
      if (run === fileReadRun.current) {
        setOutput("");
        setInput("");
        setStatus(text.fileReadError);
      }
    } finally {
      if (run === fileReadRun.current) setIsReadingFiles(false);
    }
  };

  const onEncode = () => {
    if (selectedFiles.length > 0) {
      void encodeFiles(selectedFiles);
      return;
    }
    if (input.length > MAX_TEXT_INPUT_CHARS) {
      setOutput("");
      setStatus(
        text.textInputTooLarge.replace(
          "{limit}",
          MAX_TEXT_INPUT_CHARS.toLocaleString(
            language === "es" ? "es-ES" : "en-US",
          ),
        ),
      );
      return;
    }
    if (mode === "url" && !base64UseCase.isValidUrl(input)) {
      setOutput("");
      setStatus(text.invalid);
      return;
    }
    if (mode === "data-url") {
      setOutput(base64UseCase.toDataUrl(base64UseCase.encode(input), mimeType));
    } else if (mode === "url") {
      setOutput(base64UseCase.encodeUrl(input));
    } else {
      setOutput(base64UseCase.encode(input));
    }
    setStatus("");
  };

  const onDecode = () => {
    const decodeInput =
      input.trim() || (selectedFiles.length === 1 ? output : "");
    const decodeLimit =
      selectedFiles.length === 1
        ? MAX_IMPORTED_BASE64_CHARS
        : MAX_TEXT_INPUT_CHARS;
    if (decodeInput.length > decodeLimit) {
      setOutput("");
      setStatus(
        text.textInputTooLarge.replace(
          "{limit}",
          decodeLimit.toLocaleString(language === "es" ? "es-ES" : "en-US"),
        ),
      );
      return;
    }
    if (mode === "data-url") {
      const parsed = base64UseCase.parseDataUrl(decodeInput);
      if (!parsed.ok) {
        setOutput("");
        setStatus(text.invalid);
        return;
      }
      setMimeType(parsed.mimeType);
      const result = base64UseCase.decode(parsed.base64);
      setOutput(result.ok ? result.value : "");
      setStatus(result.ok ? text.valid : text.invalid);
      return;
    }

    if (mode === "url" && !base64UseCase.isValidUrl(decodeInput)) {
      setOutput("");
      setStatus(text.invalid);
      return;
    }

    const result =
      mode === "url"
        ? base64UseCase.decodeUrl(decodeInput)
        : base64UseCase.decode(decodeInput);
    setOutput(result.ok ? result.value : "");
    setStatus(result.ok ? text.valid : text.invalid);
  };

  const onValidate = () => {
    if (input.length > MAX_TEXT_INPUT_CHARS) {
      setStatus(
        text.textInputTooLarge.replace(
          "{limit}",
          MAX_TEXT_INPUT_CHARS.toLocaleString(
            language === "es" ? "es-ES" : "en-US",
          ),
        ),
      );
      return;
    }
    const isValid =
      mode === "url"
        ? base64UseCase.isValidUrl(input)
        : mode === "data-url"
          ? base64UseCase.parseDataUrl(input).ok
          : base64UseCase.isValid(input);
    setStatus(isValid ? text.valid : text.invalid);
  };

  const onNormalize = () => {
    if (input.length > MAX_TEXT_INPUT_CHARS) {
      setOutput("");
      setStatus(
        text.textInputTooLarge.replace(
          "{limit}",
          MAX_TEXT_INPUT_CHARS.toLocaleString(
            language === "es" ? "es-ES" : "en-US",
          ),
        ),
      );
      return;
    }
    if (mode === "url") {
      if (!base64UseCase.isValidUrl(input)) {
        setOutput("");
        setStatus(text.invalid);
        return;
      }
      setOutput(base64UseCase.normalizeUrl(input));
    } else if (mode === "data-url") {
      const parsed = base64UseCase.parseDataUrl(input);
      setOutput(
        parsed.ok
          ? base64UseCase.toDataUrl(parsed.base64, parsed.mimeType)
          : "",
      );
      setStatus(parsed.ok ? "" : text.invalid);
    } else {
      setOutput(base64UseCase.normalize(input));
    }
    setStatus("");
  };

  const onSelectFiles = (files: File[]) => {
    cancelFileReads();
    setInput("");
    setOutput("");
    setStatus("");
    setSelectedFiles([]);
    setCurrentFileName("");
    if (files.length === 0) return;

    const oversizedFile = files.find((file) => file.size > MAX_FILE_BYTES);
    const totalBytes = files.reduce((total, file) => total + file.size, 0);
    if (files.length > MAX_FILES) {
      setStatus(text.tooManyFiles.replace("{limit}", String(MAX_FILES)));
      return;
    }
    if (oversizedFile) {
      setStatus(
        text.fileTooLarge
          .replace("{name}", oversizedFile.name)
          .replace("{limit}", String(MAX_FILE_BYTES / (1024 * 1024))),
      );
      return;
    }
    if (totalBytes > MAX_TOTAL_FILE_BYTES) {
      setStatus(
        text.totalTooLarge.replace(
          "{limit}",
          String(MAX_TOTAL_FILE_BYTES / (1024 * 1024)),
        ),
      );
      return;
    }

    setSelectedFiles(files);
    setCurrentFileName(
      files.length === 1
        ? files[0].name
        : text.selectedFiles.replace("{count}", String(files.length)),
    );
    setMimeType(files[0].type || "application/octet-stream");
    void encodeFiles(files);
  };

  const onInputChange = (value: string) => {
    if (selectedFiles.length > 0 || isReadingFiles) {
      cancelFileReads();
      setSelectedFiles([]);
      setCurrentFileName("");
    }
    setInput(value);
    setOutput("");
    setStatus("");
  };

  return (
    <ToolSection title={text.title}>
      <ToolField label={text.input}>
        <ToolTextarea
          className="h-44"
          maxLength={MAX_TEXT_INPUT_CHARS}
          value={input}
          onChange={(event) => onInputChange(event.target.value)}
        />
      </ToolField>
      <ToolField label={text.mode}>
        <ToolSelect
          options={[
            { value: "standard", label: text.modeStandard },
            { value: "url", label: text.modeUrl },
            { value: "data-url", label: text.modeDataUrl },
          ]}
          value={mode}
          onChange={(nextMode) => {
            modeRef.current = nextMode;
            setMode(nextMode);
            if (!isReadingFiles) {
              setOutput("");
              setStatus("");
            }
          }}
        />
      </ToolField>
      <ToolField label={text.mimeType}>
        <ToolInput
          disabled={selectedFiles.length > 0}
          value={mimeType}
          onChange={(event) => {
            setMimeType(event.target.value);
            setOutput("");
            setStatus("");
          }}
        />
      </ToolField>
      <ToolFileDrop
        accept="*/*"
        currentFileText={
          currentFileName
            ? text.currentFile.replace("{name}", currentFileName)
            : null
        }
        dropHint={text.dropHint}
        label={text.dropLabel}
        multiple
        onSelectFiles={onSelectFiles}
      />
      <ToolActions
        actions={[
          {
            label: isReadingFiles ? text.readingLabel : text.encode,
            onClick: onEncode,
            disabled:
              (input.trim().length === 0 && selectedFiles.length === 0) ||
              isReadingFiles,
          },
          {
            label: text.decode,
            onClick: onDecode,
            disabled:
              (input.trim().length === 0 &&
                !(selectedFiles.length === 1 && output.length > 0)) ||
              isReadingFiles,
          },
          {
            label: text.normalize,
            onClick: onNormalize,
            disabled: input.trim().length === 0 || isReadingFiles,
          },
          {
            label: text.validate,
            onClick: onValidate,
            disabled: input.trim().length === 0 || isReadingFiles,
          },
          {
            label: sharedText.buttons.copy,
            onClick: () => {
              void copyTextToClipboard(output);
            },
            disabled:
              output.trim().length === 0 ||
              isReadingFiles ||
              output.length > MAX_INLINE_CHARS,
          },
          {
            label: text.downloadOutput,
            onClick: () => downloadTextFile(output, "base64-output.txt"),
            disabled: output.length === 0 || isReadingFiles,
          },
          {
            label: isReadingFiles ? text.cancel : sharedText.buttons.clear,
            onClick: () => {
              if (isReadingFiles) cancelFileReads();
              setInput("");
              setOutput("");
              setStatus("");
              setCurrentFileName("");
              setSelectedFiles([]);
              setMode("standard");
              modeRef.current = "standard";
              setMimeType("text/plain");
            },
            disabled:
              input.length === 0 &&
              output.length === 0 &&
              status.length === 0 &&
              currentFileName.length === 0 &&
              selectedFiles.length === 0 &&
              mode === "standard" &&
              mimeType === "text/plain" &&
              !isReadingFiles,
          },
        ]}
      />
      {status ? (
        <p
          className="text-sm text-foreground/75"
          role={isReadingFiles ? "status" : undefined}
        >
          {status}
        </p>
      ) : null}
      {output.length > MAX_INLINE_CHARS ? (
        <p className="text-sm text-muted-foreground" role="status">
          {text.largeOutputHidden.replace(
            "{characters}",
            String(output.length),
          )}
        </p>
      ) : (
        <ToolOutputBlock className="pt-1" label={text.output} value={output} />
      )}
      {previewUrl ? (
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground/85">Preview</p>
          <div className="relative h-56 overflow-hidden rounded-md border bg-background/30 p-2">
            <Image
              alt="Base64 preview"
              className="object-contain"
              fill
              sizes="(max-width: 768px) 100vw, 480px"
              src={previewUrl}
              unoptimized
            />
          </div>
        </div>
      ) : null}
    </ToolSection>
  );
}
