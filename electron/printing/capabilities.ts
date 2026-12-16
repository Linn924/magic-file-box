import {
  DEFAULT_AUTO_TRAY,
  isVirtualPrinterName,
  type PrinterCapabilities,
} from "@shared/printing";
import { parseWindowsCapabilities } from "./parseCapabilities";

type WinSpoolerModule = typeof import("./winSpooler");

let spoolerModule: WinSpoolerModule | undefined;
function loadWinSpooler(): WinSpoolerModule {
  if (!spoolerModule) {
    spoolerModule = require("./winSpooler.cjs") as WinSpoolerModule;
  }
  return spoolerModule;
}

const ERROR_CACHE_TTL_MS = 10_000;
const cache = new Map<string, PrinterCapabilities>();
const inFlight = new Map<string, Promise<PrinterCapabilities>>();

function fallbackCapabilities(
  deviceName: string,
  warning?: string,
): PrinterCapabilities {
  return {
    deviceName,
    source: "fallback",
    trays: [{ ...DEFAULT_AUTO_TRAY }],
    papers: [],
    color: null,
    duplex: null,
    inspectedAt: Date.now(),
    warning,
  };
}


export async function getPrinterCapabilities(
  deviceName: string,
  refresh = false,
): Promise<PrinterCapabilities> {
  const key = deviceName.trim();
  if (!key) return fallbackCapabilities(deviceName, "未选择打印机。");
  const existing = inFlight.get(key);
  if (existing) return existing;
  if (!refresh) {
    const cached = cache.get(key);
    if (cached) {
      if (
        cached.source === "windows" ||
        isVirtualPrinterName(key) ||
        Date.now() - cached.inspectedAt < ERROR_CACHE_TTL_MS
      ) {
        return cached;
      }
    }
    if (isVirtualPrinterName(key)) {
      const skipped = fallbackCapabilities(
        key,
        "虚拟打印设备无物理纸盒，已跳过自动检测（可点右侧刷新手动检测）。",
      );
      cache.set(key, skipped);
      return skipped;
    }

  }
  let task!: Promise<PrinterCapabilities>;
  task = (async () => {
    try {
      if (process.platform !== "win32") {
        const result = fallbackCapabilities(
          key,
          "当前系统不支持检测打印机纸盒能力。",
        );
        cache.set(key, result);
        return result;
      }
      const raw = await loadWinSpooler().winSpooler.queryWindowsPrinterRaw(key);
      const parsed = parseWindowsCapabilities(key, raw);
      cache.set(key, parsed);
      return parsed;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const result = fallbackCapabilities(
        key,
        `检测打印机纸盒失败：${message}`,
      );
      cache.set(key, result);
      return result;
    } finally {
      if (inFlight.get(key) === task) inFlight.delete(key);
    }
  })();
  inFlight.set(key, task);
  return task;
}
