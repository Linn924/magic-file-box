import {
  STANDARD_PAPER_DMPAPER,
  matchingTrays,
  paperSize,
  type PdfPrintOptions,
  type PrinterCapabilities,
} from "@shared/printing";
import type { NativePrintLayoutMode, NativeWinPrintPayload } from "./winSpooler";

export interface NativeWinPrintInput {
  pdfFile: string;
  layoutMode: NativePrintLayoutMode;
  pages: number[];
  marginMm?: number;
}

export function buildNativeWinPrintPayload(
  options: PdfPrintOptions,
  documentName: string,
  input: NativeWinPrintInput,
  capabilities?: PrinterCapabilities,
): NativeWinPrintPayload {
  const portraitMm = paperSize({ ...options, landscape: false });
  const widthHundredthsInch = Math.round((portraitMm.width * 100) / 25.4);
  const heightHundredthsInch = Math.round((portraitMm.height * 100) / 25.4);
  const caps = capabilities?.deviceName === options.deviceName && capabilities.source === "windows"
    ? capabilities : undefined;
  const requested = options.tray || "auto";
  const matches = caps ? matchingTrays(caps, options.paper) : [];
  const tray = requested === "auto"
    ? (matches.length === 1 ? matches[0] : undefined)
    : caps?.trays.find(t => !t.isAuto && t.key === requested);
  if (requested !== "auto" && !tray)
    throw Error("所选纸盒已失效，请刷新后重新选择或使用系统打印对话框。");
  if (tray?.loadedPaper && tray.loadedPaper !== options.paper)
    throw Error(`所选纸盒已装 ${tray.loadedPaper}，与 ${options.paper} 不一致，请重新选盒或使用系统打印对话框确认。`);
  const sources = caps?.trays.filter(t => !t.isAuto) ?? [];
  if (!tray && !matches.length && sources.length && sources.every(t => t.loadedPaper))
    throw Error(`没有检测到已装 ${options.paper} 的纸盒，请刷新或使用系统打印对话框确认。`);
  const trayKey = tray?.key ?? "auto";
  const trayId = tray && tray.id > 0 ? tray.id : undefined;
  const trayName = tray?.name;
  const safeName =
    String(documentName || "Document")
      .replace(/[\x00-\x1f]/g, " ")
      .trim()
      .slice(0, 180) || "Document";
  return {
    deviceName: options.deviceName,
    documentName: safeName,
    pdfFile: input.pdfFile,
    layoutMode: input.layoutMode,
    scale: options.scale ?? "fit",
    marginMm: input.marginMm ?? 0,
    pagesPerSheet: options.pagesPerSheet ?? 1,
    pages: [...input.pages],
    paper: options.paper,
    paperKind: STANDARD_PAPER_DMPAPER[options.paper],
    widthHundredthsInch,
    heightHundredthsInch,
    landscape: options.landscape,
    copies: options.copies,
    color: options.color,
    duplex: options.duplex,
    tray: trayKey,
    trayId,
    trayName,
  };
}
