import { app, ipcMain, type WebContents } from "electron";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { PrintTemp, chargePage } from "./printTemp";
import os from "node:os";
import path from "node:path";
import {
  type PdfPrintOptions,
  type PrintSubmitResult,
  type PrinterCapabilities,
} from "@shared/printing";
import { trusted } from "../security";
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

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_RASTER_PAGES = 500;
const activeTempDirs = new Set<string>();
let temp: PrintTemp;
let quitHookInstalled = false;
let ipcInstalled = false;

interface RasterSession {
  ownerId: number;
  jobDir: string;
  pageFiles: Map<number, string>;
  usedBytes: number;
  resolve: (files: string[]) => void;
  reject: (err: Error) => void;
  settled: boolean;
}

const sessions = new Map<string, RasterSession>();

function installQuitCleanup() {
  if (quitHookInstalled) return;
  quitHookInstalled = true;
  const profile = createHash("sha256").update(app.getPath("userData")).digest("hex").slice(0,24);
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
  if (ipcInstalled) return;
  ipcInstalled = true;
  installQuitCleanup();

  ipcMain.handle(
    "print:raster-page",
    (event, token: unknown, pageIndex: unknown, pngBytes: unknown) => {
      trusted(event);
      if (typeof token !== "string") throw Error("无效打印任务令牌。");
      const session = sessions.get(token);
      if (!session || session.ownerId !== event.sender.id || session.settled) {
        throw Error("打印光栅化任务已结束或不属于当前窗口。");
      }
      if (
        typeof pageIndex !== "number" ||
        !Number.isInteger(pageIndex) ||
        pageIndex < 0 ||
        pageIndex >= MAX_RASTER_PAGES
      ) {
        throw Error("打印页索引超出限制。");
      }
      const bytes =
        pngBytes instanceof Uint8Array
          ? Buffer.from(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength)
          : Buffer.isBuffer(pngBytes)
            ? pngBytes
            : undefined;
      if (
        !bytes ||
        bytes.length < 24 ||
        !bytes.subarray(0, 8).equals(PNG_SIGNATURE)
      ) {
        throw Error("打印页面图像数据无效。");
      }
      const filePath = path.join(
        session.jobDir,
        `page-${String(pageIndex).padStart(4, "0")}.png`,
      );
      if (session.pageFiles.has(pageIndex)) throw Error("打印页面重复。");
      session.usedBytes = chargePage(session.usedBytes, bytes.length);
      writeFileSync(filePath, bytes, {flag:"wx",mode:0o600});
      session.pageFiles.set(pageIndex, filePath);
    },
  );

  ipcMain.handle(
    "print:raster-done",
    (event, token: unknown, pageCount: unknown, error?: unknown) => {
      trusted(event);
      if (typeof token !== "string") return;
      const session = sessions.get(token);
      if (!session || session.ownerId !== event.sender.id || session.settled) {
        return;
      }
      session.settled = true;
      sessions.delete(token);
      if (typeof error === "string" && error.trim()) {
        session.reject(Error(error.trim()));
        return;
      }
      const count = typeof pageCount === "number" ? pageCount : 0;
      if (!Number.isInteger(count) || count < 1 || count > MAX_RASTER_PAGES) {
        session.reject(Error("打印渲染页数无效。"));
        return;
      }
      const files: string[] = [];
      for (let i = 0; i < count; i++) {
        const f = session.pageFiles.get(i);
        if (!f) {
          session.reject(Error(`缺少第 ${i + 1} 页的渲染图像。`));
          return;
        }
        files.push(f);
      }
      session.resolve(files);
    },
  );
}

export async function submitNativeWinPrint(params: {
  webContents: WebContents;
  token: string;
  options: PdfPrintOptions;
  documentName: string;
  capabilities?: PrinterCapabilities;
  signal: AbortSignal;
}): Promise<PrintSubmitResult> {
  const { webContents, token, options, documentName, capabilities, signal } =
    params;
  if (signal.aborted) return { status: "cancelled" };
  if (webContents.isDestroyed()) {
    return { status: "failed", reason: "打印窗口已关闭。" };
  }

  const payload = buildNativeWinPrintPayload(options, documentName, [], capabilities);
  const pdfBuffer = await webContents.printToPDF({
    preferCSSPageSize: true,
    printBackground: true,
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
  });
  if (signal.aborted) return { status: "cancelled" };
  if (webContents.isDestroyed()) {
    return { status: "failed", reason: "打印窗口已关闭。" };
  }

  const jobDir = temp.create();
  activeTempDirs.add(jobDir);
  try {
    const pageFiles = await new Promise<string[]>((resolve, reject) => {
      const session: RasterSession = {
        ownerId: webContents.id,
        jobDir,
        pageFiles: new Map(),
        usedBytes: 0,
        resolve: (files) => {
          signal.removeEventListener("abort", onAbort);
          webContents.removeListener("destroyed", onDestroyed);
          resolve(files);
        },
        reject: (err) => {
          signal.removeEventListener("abort", onAbort);
          webContents.removeListener("destroyed", onDestroyed);
          reject(err);
        },
        settled: false,
      };
      const fail = (err: Error) => {
        if (session.settled) return;
        session.settled = true;
        sessions.delete(token);
        session.reject(err);
      };
      const onAbort = () => fail(Error("cancelled"));
      const onDestroyed = () => fail(Error("打印窗口已关闭。"));
      signal.addEventListener("abort", onAbort, { once: true });
      webContents.once("destroyed", onDestroyed);
      sessions.set(token, session);
      webContents.send("print:rasterize", {
        token,
        pdfBytes: new Uint8Array(pdfBuffer),
        dpi: 200,
      });
    });

    if (signal.aborted) return { status: "cancelled" };
    if (pageFiles.length < 1) {
      return { status: "failed", reason: "未生成可提交的打印页面。" };
    }

    payload.pageFiles = pageFiles;
    const outcome = await loadWinSpooler().winSpooler.executeWindowsPrintJob(
      payload,
      signal,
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
    return { status: "failed", reason: msg };
  } finally {
    sessions.delete(token);
    temp.remove(jobDir);
    activeTempDirs.delete(jobDir);
  }
}
