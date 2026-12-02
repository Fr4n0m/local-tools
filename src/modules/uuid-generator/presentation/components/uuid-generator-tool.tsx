"use client";

import { useMemo, useState } from "react";

import { generateUuidsUseCase } from "@/modules/uuid-generator/application/generate-uuids-use-case";
import en from "@/modules/uuid-generator/presentation/i18n/en.json";
import es from "@/modules/uuid-generator/presentation/i18n/es.json";
import { copyTextToClipboard } from "@/shared/lib/clipboard";
import { downloadTextFile } from "@/shared/lib/download";
import { sanitizeIntInput } from "@/shared/lib/safe-input";
import { ToolActions } from "@/shared/presentation/components/tool-actions";
import {
  ToolField,
  ToolSelect,
  ToolOutputBlock,
  ToolSection,
  ToolSwitch,
  ToolToggleField,
  ToolInput,
} from "@/shared/presentation/components/tool-form";
import type { Language } from "@/shared/presentation/i18n";
import { sharedMessages } from "@/shared/presentation/i18n";

type Props = { language: Language };

export function UuidGeneratorTool({ language }: Props) {
  const text = useMemo(() => (language === "es" ? es : en), [language]);
  const sharedText = sharedMessages[language];
  const [amount, setAmount] = useState(5);
  const [version, setVersion] = useState<"v4" | "v7" | "nil">("v4");
  const [stripHyphens, setStripHyphens] = useState(false);
  const [uppercase, setUppercase] = useState(false);
  const [outputFormat, setOutputFormat] = useState<"lines" | "json" | "csv">(
    "lines",
  );
  const [result, setResult] = useState<string[]>([]);
  const output =
    outputFormat === "json"
      ? JSON.stringify(result, null, 2)
      : outputFormat === "csv"
        ? [text.csvHeader, ...result.map((value) => `"${value}"`)].join("\n")
        : result.join("\n");

  const onGenerate = () => {
    setResult(
      generateUuidsUseCase(amount, { stripHyphens, uppercase, version }),
    );
  };

  return (
    <ToolSection title={text.title}>
      <ToolField label={text.amount}>
        <ToolInput
          type="number"
          min={1}
          max={100}
          value={amount}
          onChange={(event) => {
            const nextAmount = sanitizeIntInput(event.target.value, 5, 1, 100);
            if (nextAmount !== amount) setResult([]);
            setAmount(nextAmount);
          }}
        />
      </ToolField>
      <ToolField label={text.version}>
        <ToolSelect
          options={[
            { value: "v4", label: text.versionV4 },
            { value: "v7", label: text.versionV7 },
            { value: "nil", label: text.versionNil },
          ]}
          value={version}
          onChange={(value) => {
            const nextVersion = value as "v4" | "v7" | "nil";
            if (nextVersion !== version) setResult([]);
            setVersion(nextVersion);
          }}
        />
      </ToolField>
      <ToolField label={text.outputFormat}>
        <ToolSelect
          options={[
            { value: "lines", label: text.formatLines },
            { value: "json", label: "JSON" },
            { value: "csv", label: "CSV" },
          ]}
          value={outputFormat}
          onChange={(value) =>
            setOutputFormat(value as "lines" | "json" | "csv")
          }
        />
      </ToolField>
      {version === "nil" ? (
        <p className="text-sm text-foreground/65">{text.nilHint}</p>
      ) : null}
      <ToolToggleField label={text.stripHyphens}>
        <ToolSwitch
          checked={stripHyphens}
          onChange={(checked) => {
            if (checked !== stripHyphens) setResult([]);
            setStripHyphens(checked);
          }}
        />
      </ToolToggleField>
      <ToolToggleField label={text.uppercase}>
        <ToolSwitch
          checked={uppercase}
          onChange={(checked) => {
            if (checked !== uppercase) setResult([]);
            setUppercase(checked);
          }}
        />
      </ToolToggleField>
      <ToolActions
        actions={[
          {
            label: text.generate,
            onClick: onGenerate,
            disabled: Number.isNaN(amount),
          },
          {
            label: sharedText.buttons.copy,
            onClick: () => {
              void copyTextToClipboard(output);
            },
            disabled: result.length === 0,
          },
          {
            label:
              outputFormat === "json"
                ? text.downloadJson
                : outputFormat === "csv"
                  ? text.downloadCsv
                  : text.download,
            onClick: () => {
              const extension = outputFormat === "lines" ? "txt" : outputFormat;
              const contentType =
                outputFormat === "json"
                  ? "application/json;charset=utf-8"
                  : outputFormat === "csv"
                    ? "text/csv;charset=utf-8"
                    : "text/plain;charset=utf-8";
              downloadTextFile(output, `uuids.${extension}`, contentType);
            },
            disabled: result.length === 0,
          },
          {
            label: sharedText.buttons.clear,
            onClick: () => {
              setAmount(5);
              setVersion("v4");
              setOutputFormat("lines");
              setStripHyphens(false);
              setUppercase(false);
              setResult([]);
            },
            disabled:
              amount === 5 &&
              version === "v4" &&
              outputFormat === "lines" &&
              !stripHyphens &&
              !uppercase &&
              result.length === 0,
          },
        ]}
      />
      <ToolOutputBlock className="pt-1" label={text.result} value={output} />
    </ToolSection>
  );
}
