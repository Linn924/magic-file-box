import { codeExtensions } from "./codeFormats";
import type { PreviewFile } from "./contracts";
import { resolveLanguageMapping, type LanguageMappingRule } from "./languageMapping";

export type PrintPaperSize = "A4" | "A3" | "A5" | "A6" | "Letter" | "Legal";
export const PRINTABLE_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg"]);
export const PRINTABLE_TIFF_EXTS = new Set(["tif", "tiff"]);
export const PRINTABLE_EXCEL_EXTS = new Set(["xlsx", "xls", "csv", "tsv"]);
export const PRINTABLE_TEXT_EXTS = new Set([
  "txt",
  "text",
  "log",
  "md",
  "json",
  "jsonc",
  "json5",
  "xml",
  "ini",
  "toml",
  "yaml",
  "yml",
  ...codeExtensions,
]);

export function isPrintableFile(
  file?: Pick<PreviewFile, "ext" | "name" | "source"> | null,
  rules: readonly LanguageMappingRule[] = [],
): boolean {
  if (!file) return false;
  if (file.source && file.source.kind !== "pdf") return false;
  const ext = String(file.ext || "").toLowerCase();
  if (
    ext === "pdf" ||
    ext === "ofd" ||
    ext === "docx" ||
    PRINTABLE_IMAGE_EXTS.has(ext) ||
    PRINTABLE_TIFF_EXTS.has(ext) ||
    PRINTABLE_EXCEL_EXTS.has(ext) ||
    PRINTABLE_TEXT_EXTS.has(ext)
  ) {
    return true;
  }
  return Boolean(file.name && resolveLanguageMapping(file.name, rules).kind === "rule");
}
export const STANDARD_PAPER_DMPAPER: Record<PrintPaperSize, number> = {
  Letter: 1,
  Legal: 5,
  A3: 8,
  A4: 9,
  A5: 11,
  A6: 70,
};
export interface PrinterTray {
  id: number;
  key: string;
  name: string;
  schemaName?: string;
  loadedPaper?: PrintPaperSize | string;
  isAuto?: boolean;
}
export interface PrinterPaper {
  id: number;
  name: string;
  standard?: PrintPaperSize;
  widthMm?: number;
  heightMm?: number;
}
export interface PrinterCapabilities {
  deviceName: string;
  source: "windows" | "fallback";
  trays: PrinterTray[];
  papers: PrinterPaper[];
  color: boolean | null;
  duplex: boolean | null;
  defaultPaper?: PrintPaperSize;
  inspectedAt: number;
  warning?: string;
}
export const DEFAULT_AUTO_TRAY: PrinterTray = {
  id: 15,
  key: "auto",
  name: "自动选择",
  isAuto: true,
};
const VIRTUAL_PRINTER_RE =
  /\b(pdf|xps|onenote|one\s*note|fax|virtual)\b|microsoft print to pdf|导出为\s*wps\s*pdf|wps\s*pdf|foxit.*pdf|adobe pdf|虚拟|传真/i;
export function isVirtualPrinterName(name: string): boolean {
  return VIRTUAL_PRINTER_RE.test(String(name || ""));
}
export interface PrintSubmitResult { status:'submitted'|'cancelled'|'failed'; reason?:string }
export interface Printer {
  name: string;
  displayName: string;
  isDefault: boolean;
  /** Best-effort driver status string when Electron exposes it. */
  status?: string;
  description?: string;
}
export type PrintScale = "fit" | "actual" | "shrink";
export type PrintPageOrder = "forward" | "reverse" | "odd" | "even";
export type PrintPagesPerSheet = 1 | 2 | 4;
export type PaperHintLevel = "info" | "warn" | null;
export interface PaperSupportHint {
  level: NonNullable<PaperHintLevel>;
  text: string;
}
export function matchingTrays(caps: PrinterCapabilities, paper: PrintPaperSize) {
  return caps.trays.filter(t => !t.isAuto && t.loadedPaper === paper);
}
/**
 * Best-effort paper & tray support warning before submit. Never blocks printing.
 * Uses real Windows capability data when available; otherwise falls back to heuristics.
 */
export function paperSupportHint(
  paper: PrintPaperSize,
  printer?: {
    name?: string;
    displayName?: string;
    description?: string;
    status?: string;
  },
  capabilities?: PrinterCapabilities,
  trayKey?: string,
): PaperSupportHint | null {
  if (!paper) return null;
  if (capabilities?.source === "windows") {
    if (
      capabilities.papers.length > 0 &&
      !capabilities.papers.some((p) => p.standard === paper)
    ) {
      return {
        level: "warn",
        text: `打印机驱动未报告支持 ${paper}，建议改用驱动支持的纸张，或勾选「使用系统打印对话框」手动配置。`,
      };
    }
    if (capabilities.trays.length > 0) {
      const selectedTray = trayKey
        ? capabilities.trays.find((t) => t.key === trayKey)
        : undefined;
      const matchingLoaded = matchingTrays(capabilities, paper);
      if (trayKey && trayKey !== "auto" && !selectedTray) {
        return {level:"warn", text:"所选纸盒已失效，请重新选择纸盒或使用系统打印对话框。"};
      }
      const loadedTrays = capabilities.trays.filter(
        (t) => !t.isAuto && Boolean(t.loadedPaper),
      );
      if (
        selectedTray &&
        !selectedTray.isAuto &&
        selectedTray.loadedPaper &&
        selectedTray.loadedPaper !== paper
      ) {
        if (matchingLoaded.length > 0) {
          return {
            level: "warn",
            text: `所选「${selectedTray.name}」检测为已装 ${selectedTray.loadedPaper}，与 ${paper} 不一致；检测到「${matchingLoaded[0]!.name}」已装 ${paper}，建议切换纸盒。`,
          };
        }
        return {
          level: "warn",
          text: `所选「${selectedTray.name}」检测为已装 ${selectedTray.loadedPaper}，与 ${paper} 不一致，请确认纸盒内实际纸张。`,
        };
      }
      if ((!selectedTray || selectedTray.isAuto) && loadedTrays.length > 0) {
        if (matchingLoaded.length > 0) {
          return {
            level: "info",
            text: matchingLoaded.length === 1
              ? `检测到「${matchingLoaded[0].name}」已装 ${paper}，静默打印将指定该纸盒。`
              : `多个纸盒已装 ${paper}，由驱动选盒，也可手动指定。`,
          };
        }
        if (matchingLoaded.length === 0) {
          const summary = loadedTrays
            .map((t) => `${t.name}(${t.loadedPaper})`)
            .join("、");
          const hasManual = capabilities.trays.some(
            (t) => !t.isAuto && !t.loadedPaper,
          );
          return {
            level: "warn",
            text: hasManual
              ? `各纸盒检测结果中未见已装 ${paper}（已检测：${summary}），请确认纸张或改选手动送纸。`
              : `各纸盒检测结果中未见已装 ${paper}（已检测：${summary}），请确认打印机内已放置 ${paper} 纸张。`,
          };
        }
      }
    }
    if (paper === "A4") return null;
    return {
      level: "info",
      text: trayKey && trayKey !== "auto" ? `已指定纸盒，请核对是否装有 ${paper}。` : `已选择 ${paper}，未确认装纸信息，由驱动选盒。`,
    };
  }
  if (paper === "A4") return null;
  const blob =
    `${printer?.name || ""} ${printer?.displayName || ""} ${printer?.description || ""} ${printer?.status || ""}`.toLowerCase();
  if (/pdf|virtual|foxit|wps|one.?note|xps|print to/.test(blob))
    return {
      level: "warn",
      text: `当前打印机多为虚拟打印设备，可能不支持 ${paper}。建议改用 A4，或在系统打印机首选项中启用 ${paper} 后再打印。`,
    };
  if (paper === "A3" || paper === "A6")
    return {
      level: "warn",
      text: `${paper} 非常用办公纸张，打印机可能不支持。失败时请改用 A4，或在驱动中启用 ${paper}。`,
    };
  return {
    level: "info",
    text: `已选择 ${paper}。若提交失败，说明打印机可能不支持 ${paper}，请改用 A4 或在驱动中启用该尺寸。`,
  };
}
export interface PdfPrintOptions {
  deviceName: string;
  copies: number;
  paper: PrintPaperSize;
  landscape: boolean;
  color: boolean;
  duplex: "simplex" | "longEdge" | "shortEdge";
  range: string;
  /** fit = scale to paper (may enlarge); actual = 100%; shrink = only shrink if larger. */
  scale: PrintScale;
  /** Page sequence after range filter. */
  pageOrder: PrintPageOrder;
  /** Logical pages imposed per physical sheet (1, 2, or 4). */
  pagesPerSheet?: PrintPagesPerSheet;
  /** Paper tray key ("auto", "bin:<id>", or "schema:<name>"). */
  tray?: string;
  /** When true, open the OS print dialog instead of silent native submission. */
  useSystemDialog?: boolean;
}
export interface PdfPrintJob {
  /** Main-process job identity, never stored in user settings. */
  token?: string;
  file: PreviewFile;
  options: PdfPrintOptions;
}
export const printDefaults: PdfPrintOptions = {
  deviceName: "",
  copies: 1,
  paper: "A4",
  landscape: false,
  color: true,
  duplex: "simplex",
  range: "",
  scale: "fit",
  pageOrder: "forward",
  pagesPerSheet: 1,
  tray: "auto",
  useSystemDialog: false,
};
const papers = ["A4", "A3", "A5", "A6", "Letter", "Legal"] as const;
const duplexes = ["simplex", "longEdge", "shortEdge"] as const;
const scales = ["fit", "actual", "shrink"] as const;
const orders = ["forward", "reverse", "odd", "even"] as const;
const pagesPerSheetChoices = [1, 2, 4] as const;
const trayPattern = /^(auto|bin:\d+|schema:[\w:.-]+)$/;
export function validatePrintOptions(value: PdfPrintOptions): PdfPrintOptions {
  const trayValid =
    value?.tray === undefined ||
    (typeof value.tray === "string" &&
      value.tray.length >= 1 &&
      value.tray.length <= 120 &&
      trayPattern.test(value.tray));
  const systemDialogValid =
    value?.useSystemDialog === undefined ||
    typeof value.useSystemDialog === "boolean";
  const nupRaw = value?.pagesPerSheet;
  const nupValid =
    nupRaw === undefined ||
    pagesPerSheetChoices.includes(nupRaw as PrintPagesPerSheet);
  if (
    !value ||
    typeof value.deviceName !== "string" ||
    !value.deviceName ||
    !Number.isInteger(value.copies) ||
    value.copies < 1 ||
    value.copies > 99 ||
    !papers.includes(value.paper) ||
    !duplexes.includes(value.duplex) ||
    !scales.includes(value.scale ?? "fit") ||
    !orders.includes(value.pageOrder ?? "forward") ||
    typeof value.landscape !== "boolean" ||
    typeof value.color !== "boolean" ||
    typeof value.range !== "string" ||
    value.range.length > 500 ||
    !trayValid ||
    !systemDialogValid ||
    !nupValid
  )
    throw Error("请检查打印机、份数和纸张设置。");
  return {
    deviceName: value.deviceName,
    copies: value.copies,
    paper: value.paper,
    landscape: value.landscape,
    color: value.color,
    duplex: value.duplex,
    range: value.range,
    scale: value.scale ?? "fit",
    pageOrder: value.pageOrder ?? "forward",
    pagesPerSheet: value.pagesPerSheet ?? 1,
    tray: value.tray || "auto",
    useSystemDialog: Boolean(value.useSystemDialog),
  };
}
export function selectedPages(range: string, count: number): number[] {
  if (!range.trim()) return Array.from({ length: count }, (_, i) => i + 1);
  const result = new Set<number>();
  for (const part of range.split(/[,，]/)) {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw Error("页码请填写为 1-3,5。");
    const from = Number(match[1]),
      to = Number(match[2] || match[1]);
    if (from < 1 || to < from || to > count)
      throw Error(`页码范围应在 1–${count} 之间。`);
    for (let n = from; n <= to; n++) result.add(n);
  }
  return [...result].sort((a, b) => a - b);
}
export function applyPageOrder(
  pages: number[],
  order: PrintPageOrder,
): number[] {
  if (order === "odd") return pages.filter((n) => n % 2 === 1);
  if (order === "even") return pages.filter((n) => n % 2 === 0);
  if (order === "reverse") return [...pages].reverse();
  return pages;
}
export function nupGrid(
  pagesPerSheet: PrintPagesPerSheet = 1,
  landscape = false,
): { cols: number; rows: number } {
  if (pagesPerSheet === 4) return { cols: 2, rows: 2 };
  if (pagesPerSheet === 2) return landscape ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
  return { cols: 1, rows: 1 };
}
export function sheetGroups<T>(
  pages: readonly T[],
  pagesPerSheet: PrintPagesPerSheet = 1,
): T[][] {
  const n = pagesPerSheet === 2 || pagesPerSheet === 4 ? pagesPerSheet : 1;
  const groups: T[][] = [];
  for (let i = 0; i < pages.length; i += n) {
    groups.push(pages.slice(i, i + n));
  }
  return groups;
}
/** PDF pages already carry their own margins; native printing bounds to hardware printable area. */
export function contentBoxMm(paper: { width: number; height: number }) {
  return { width: paper.width, height: paper.height };
}
export function printScaleFactor(
  originalPt: { width: number; height: number },
  paperMm: { width: number; height: number },
  mode: PrintScale,
): number {
  const box = contentBoxMm(paperMm);
  const boxW = (box.width * 72) / 25.4;
  const boxH = (box.height * 72) / 25.4;
  const fit = Math.min(
    boxW / (originalPt.width || 1),
    boxH / (originalPt.height || 1),
  );
  if (mode === "actual") return 1;
  if (mode === "shrink") return Math.min(1, fit);
  return fit;
}

export function paperSize(options: PdfPrintOptions) {
  let [width, height] =
    options.paper === "A3"
      ? [297, 420]
      : options.paper === "A5"
        ? [148, 210]
        : options.paper === "A6"
          ? [105, 148]
          : options.paper === "Letter"
            ? [215.9, 279.4]
            : options.paper === "Legal"
              ? [215.9, 355.6]
              : [210, 297];
  if (options.landscape) [width, height] = [height, width];
  return { width, height };
}
