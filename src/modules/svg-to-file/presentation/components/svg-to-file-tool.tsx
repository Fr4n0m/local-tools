"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  hasUnsupportedSvgImage,
  normalizeSvgContent,
  toPngName,
  toSvgDataUrl,
  toSvgName,
} from "@/modules/svg-to-file/domain/svg-file";
import en from "@/modules/svg-to-file/presentation/i18n/en.json";
import es from "@/modules/svg-to-file/presentation/i18n/es.json";
import { downloadBlob, downloadTextFile } from "@/shared/lib/download";
import { sanitizeIntInput } from "@/shared/lib/safe-input";
import { ToolActions } from "@/shared/presentation/components/tool-actions";
import {
  ToolField,
  ToolInput,
  ToolSection,
  ToolTextarea,
} from "@/shared/presentation/components/tool-form";
import type { Language } from "@/shared/presentation/i18n";
import { sharedMessages } from "@/shared/presentation/i18n";

type Props = { language: Language };

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180">
  <rect width="320" height="180" rx="24" fill="#14213d"/>
  <circle cx="84" cy="90" r="44" fill="#fca311"/>
  <text x="150" y="99" fill="#ffffff" font-family="ui-sans-serif, system-ui" font-size="24">LocalTools</text>
</svg>`;
const MAX_PNG_AREA = 12_000_000;

export function SvgToFileTool({ language }: Props) {
  const text = useMemo(() => (language === "es" ? es : en), [language]);
  const sharedText = sharedMessages[language];
  const [svgInput, setSvgInput] = useState(SAMPLE_SVG);
  const [filename, setFilename] = useState("localtools-graphic");
  const [width, setWidth] = useState(640);
  const [height, setHeight] = useState(360);
  const [renderError, setRenderError] = useState<"failed" | "tooLarge" | null>(
    null,
  );
  const [isPngBusy, setIsPngBusy] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const pngInFlightRef = useRef(false);
  const pngGenerationRef = useRef(0);
  const activeImageRef = useRef<HTMLImageElement | null>(null);
  const mountedRef = useRef(true);
  const importRunRef = useRef(0);
  const sanitizedSvg = useMemo(() => normalizeSvgContent(svgInput), [svgInput]);
  const unsupportedImage = useMemo(
    () => hasUnsupportedSvgImage(svgInput),
    [svgInput],
  );
  const svg = useSyncExternalStore(
    () => () => {},
    () => sanitizedSvg,
    () => "",
  );
  const isValid = Boolean(svg);
  const previewUrl = useMemo(
    () => (isValid ? toSvgDataUrl(svg) : ""),
    [isValid, svg],
  );

  const invalidatePendingPng = () => {
    pngGenerationRef.current += 1;
    if (activeImageRef.current) activeImageRef.current.src = "data:,";
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      invalidatePendingPng();
    };
  }, []);

  const onDownloadSvg = () => {
    if (!isValid) return;
    downloadTextFile(svg, toSvgName(filename), "image/svg+xml;charset=utf-8");
  };

  const onImportSvg = async (file?: File) => {
    if (!file) return;
    const importRun = ++importRunRef.current;
    if (file.size > 1024 * 1024) {
      setSourceError(text.svgFileTooLarge);
      return;
    }
    if (
      !file.name.toLowerCase().endsWith(".svg") &&
      file.type !== "image/svg+xml"
    ) {
      setSourceError(text.svgFileInvalid);
      return;
    }
    try {
      const source = await file.text();
      if (!mountedRef.current || importRunRef.current !== importRun) return;
      invalidatePendingPng();
      setSvgInput(source);
      setFilename(file.name.replace(/\.svg$/i, ""));
      setRenderError(null);
      setSourceError("");
    } catch {
      if (mountedRef.current && importRunRef.current === importRun) {
        setSourceError(text.svgFileInvalid);
      }
    }
  };

  const onDownloadPng = async () => {
    if (!isValid || pngInFlightRef.current) return;
    const safeWidth = Math.max(32, Math.min(4000, width));
    const safeHeight = Math.max(32, Math.min(4000, height));
    if (safeWidth * safeHeight > MAX_PNG_AREA) {
      setRenderError("tooLarge");
      return;
    }

    pngInFlightRef.current = true;
    const generation = pngGenerationRef.current;
    setIsPngBusy(true);
    setRenderError(null);
    let image: HTMLImageElement | null = null;
    let canvas: HTMLCanvasElement | null = null;
    try {
      image = new Image();
      const rasterSource = image;
      activeImageRef.current = rasterSource;
      await new Promise<void>((resolve, reject) => {
        rasterSource.onload = () => resolve();
        rasterSource.onerror = () => reject(new Error("Unable to render SVG"));
        rasterSource.src = previewUrl;
      });
      if (generation !== pngGenerationRef.current) return;

      canvas = document.createElement("canvas");
      const rasterCanvas = canvas;
      rasterCanvas.width = safeWidth;
      rasterCanvas.height = safeHeight;
      const ctx = rasterCanvas.getContext("2d");
      if (!ctx) throw new Error("Canvas is unavailable");
      ctx.clearRect(0, 0, safeWidth, safeHeight);
      ctx.drawImage(rasterSource, 0, 0, safeWidth, safeHeight);

      const blob = await new Promise<Blob | null>((resolve) =>
        rasterCanvas.toBlob((value) => resolve(value), "image/png"),
      );
      if (!blob) throw new Error("PNG encoding failed");
      if (generation !== pngGenerationRef.current) return;
      downloadBlob(blob, toPngName(filename));
    } catch {
      if (mountedRef.current && generation === pngGenerationRef.current) {
        setRenderError("failed");
      }
    } finally {
      if (image) {
        image.onload = null;
        image.onerror = null;
        image.src = "data:,";
      }
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      image = null;
      canvas = null;
      if (activeImageRef.current) activeImageRef.current = null;
      pngInFlightRef.current = false;
      if (mountedRef.current) setIsPngBusy(false);
    }
  };

  return (
    <ToolSection title={text.title}>
      <ToolField htmlFor="svg-input" label={text.svgInput}>
        <ToolTextarea
          className="h-56"
          id="svg-input"
          onChange={(event) => {
            importRunRef.current += 1;
            invalidatePendingPng();
            setSvgInput(event.target.value);
            setRenderError(null);
            setSourceError("");
          }}
          spellCheck={false}
          value={svgInput}
        />
      </ToolField>

      <ToolField label={text.importSvg}>
        <input
          accept=".svg,image/svg+xml"
          aria-label={text.importSvg}
          className="block w-full text-sm"
          onChange={(event) => {
            void onImportSvg(event.target.files?.[0]);
            event.currentTarget.value = "";
          }}
          type="file"
        />
        <p className="mt-1 text-xs text-muted-foreground">{text.svgFileHint}</p>
      </ToolField>
      {sourceError ? (
        <p className="text-sm text-destructive" role="alert">
          {sourceError}
        </p>
      ) : null}

      <div className="grid gap-3 md:grid-cols-3">
        <ToolField htmlFor="svg-filename" label={text.filename}>
          <ToolInput
            id="svg-filename"
            onChange={(event) => setFilename(event.target.value)}
            value={filename}
          />
        </ToolField>
        <ToolField htmlFor="svg-width" label={text.width}>
          <ToolInput
            id="svg-width"
            max={4000}
            min={32}
            onChange={(event) =>
              setWidth(sanitizeIntInput(event.target.value, 640, 32, 4000))
            }
            type="number"
            value={width}
          />
        </ToolField>
        <ToolField htmlFor="svg-height" label={text.height}>
          <ToolInput
            id="svg-height"
            max={4000}
            min={32}
            onChange={(event) =>
              setHeight(sanitizeIntInput(event.target.value, 360, 32, 4000))
            }
            type="number"
            value={height}
          />
        </ToolField>
      </div>

      <ToolActions
        actions={[
          { label: text.exportSvg, onClick: onDownloadSvg, disabled: !isValid },
          {
            label: isPngBusy ? text.exportPngBusy : text.exportPng,
            onClick: () => void onDownloadPng(),
            disabled: !isValid || isPngBusy,
          },
          {
            label: sharedText.buttons.clear,
            onClick: () => {
              importRunRef.current += 1;
              invalidatePendingPng();
              setSvgInput("");
              setSourceError("");
              setRenderError(null);
              setFilename("image");
              setWidth(640);
              setHeight(360);
            },
          },
        ]}
      />

      {!svg ? (
        <p
          className={`text-sm ${svgInput.trim() ? "text-destructive" : "text-muted-foreground"}`}
        >
          {unsupportedImage
            ? text.unsupportedSvgImage
            : svgInput.trim()
              ? text.invalidSvg
              : text.empty}
        </p>
      ) : (
        <div className="space-y-2">
          <p className="text-sm">{text.preview}</p>
          {renderError ? (
            <p className="text-sm text-destructive">
              {renderError === "tooLarge"
                ? text.pngTooLarge
                : text.pngRenderFailed}
            </p>
          ) : null}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt={text.preview}
            className="max-h-80 w-full rounded-md border bg-background/40 object-contain p-2"
            src={previewUrl}
          />
        </div>
      )}
    </ToolSection>
  );
}
