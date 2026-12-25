import { app, type WebContents } from "electron";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { PrintTemp, chargePdfBytes } from "./printTemp";
import os from "node:os";
import path from "node:path";
import {
  applyPageOrder,
  selectedPages,
  type PdfPrintOptions,
  type PrintSubmitResult,
  type PrinterCapabilities,
} from "@shared/printing";
import { buildNativeWinPrintPayload } from "./nativePayload";
export { buildNativeWinPrintPayload } from "./nativePayload";

type WinSpoolerModule = typeof import("./winSpooler");

let spoolerModule: WinSpoolerModule | undefined;
function loadWinSpooler(): WinSpoolerModule {
  if (!spoolerModule) {
    spoolerModule = require("./winSpooler.cjs") as WinSpoolerModule;
  }
  return spoolerModule;
}

const activeTempDirs = new Set<string>();
let temp: PrintTemp;
let quitHookInstalled = false;

function installQuitCleanup() {
  if (quitHookInstalled) return;
  quitHookInstalled = true;
  const profile = createHash("sha256").update(app.getPath("userData")).digest("hex").slice(0, 24);
  temp = new PrintTemp(path.join(os.tmpdir(), "mfb-print-v2-" + profile));
  temp.recover();
  app.once("will-quit", () => {
    for (const dir of activeTempDirs) {
      temp.remove(dir);
    }
    activeTempDirs.clear();
    temp.retry();
  });
}

export function setupNativeWinPrintIpc() {
  installQuitCleanup();
}

export async function submitNativeWinPrint(params: {
  options: PdfPrintOptions;
  documentName: string;
  capabilities?: PrinterCapabilities;
  signal: AbortSignal;
  sourcePdfBytes?: Uint8Array;
  password?: string;
  webContents?: WebContents;
}): Promise<PrintSubmitResult> {
  const {
    options,
    documentName,
    capabilities,
    signal,
    sourcePdfBytes,
    password,
    webContents,
  } = params;
  if (signal.aborted) return { status: "cancelled" };

  const layoutMode = sourcePdfBytes ? "source" : "prebuilt";
  if (!sourcePdfBytes && (!webContents || webContents.isDestroyed())) {
    return { status: "failed", reason: "打印窗口已关闭。" };
  }

  // Validate printer tray / paper compatibility before rendering or writing temp files.
  buildNativeWinPrintPayload(
    options,
    documentName,
    { pdfFile: "", layoutMode, pages: [] },
    capabilities,
  );

  let pdfBytes: Uint8Array;
  if (sourcePdfBytes) {
    pdfBytes = sourcePdfBytes;
  } else {
    const buffer = await webContents!.printToPDF({
      preferCSSPageSize: true,
      printBackground: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    if (signal.aborted) return { status: "cancelled" };
    if (webContents!.isDestroyed()) {
      return { status: "failed", reason: "打印窗口已关闭。" };
    }
    pdfBytes = buffer;
  }

  chargePdfBytes(pdfBytes.byteLength);
  installQuitCleanup();
  const jobDir = temp.create();
  activeTempDirs.add(jobDir);
  try {
    const pdfFile = path.join(jobDir, "document.pdf");
    writeFileSync(pdfFile, pdfBytes, { flag: "wx", mode: 0o600 });

    const spooler = loadWinSpooler().winSpooler;
    const inspected = await spooler.inspectPdfDocument(pdfFile, password, signal);
    if (signal.aborted) return { status: "cancelled" };
    if (!inspected.ok) {
      throw Error(inspected.error || "无法解析待打印 PDF 文档。");
    }
    if (inspected.printAllowed === false) {
      throw Error("此 PDF 不允许打印。");
    }
    const pageCount = inspected.pageCount || 0;
    let pages: number[];
    if (layoutMode === "source") {
      const ranged = selectedPages(options.range || "", pageCount);
      pages = applyPageOrder(ranged, options.pageOrder || "forward");
      if (!pages.length) {
        throw Error("按当前页码范围与页序没有可打印的页。");
      }
    } else {
      pages = Array.from({ length: pageCount }, (_, i) => i + 1);
    }

    const payload = buildNativeWinPrintPayload(
      options,
      documentName,
      { pdfFile, layoutMode, pages },
      capabilities,
    );
    const outcome = await spooler.executeWindowsPrintJob(
      payload,
      signal,
      password ? { password } : undefined,
    );
    if (outcome.ok) return { status: "submitted" };
    if (outcome.cancelled) return { status: "cancelled" };
    return {
      status: "failed",
      reason: outcome.error || "Windows 原生打印提交失败",
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "cancelled" || signal.aborted) {
      return { status: "cancelled" };
    }
    throw err instanceof Error ? err : Error(msg);
  } finally {
    temp.remove(jobDir);
    activeTempDirs.delete(jobDir);
  }
}
