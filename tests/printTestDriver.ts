import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RawWindowsPrinterCapabilities } from "../electron/printing/parseCapabilities";
import type {
  NativePrintLayoutMode,
  NativeWinPrintOutcome,
  NativeWinPrintPayload,
  PdfInspectPageSize,
  PdfInspectResult,
  VectorPrintSelfTestResult,
} from "../electron/printing/winSpooler";

export interface RecordedNativePrint {
  payload: NativeWinPrintPayload;
  jobDir: string;
  layoutMode: NativePrintLayoutMode;
  pdfByteLength: number;
  pdfPageCount: number;
  pdfPages: PdfInspectPageSize[];
  hasVectorFont: boolean;
  tempDirCleaned: boolean;
}

const defaultCapabilities: RawWindowsPrinterCapabilities = {
  isValid: true,
  supportsColor: true,
  canDuplex: true,
  defaultPaperKind: 9,
  paperSources: [
    { rawKind: 15, sourceName: "Automatically Select", kind: "AutomaticFeed" },
    { rawKind: 259, sourceName: "纸盒 1", kind: "Custom" },
    { rawKind: 258, sourceName: "纸盒 2", kind: "Custom" },
    { rawKind: 257, sourceName: "手动送纸", kind: "Manual" },
  ],
  paperSizes: [
    { rawKind: 8, paperName: "A3", widthHundredthsInch: 1169, heightHundredthsInch: 1654, kind: "A3" },
    { rawKind: 9, paperName: "A4", widthHundredthsInch: 827, heightHundredthsInch: 1169, kind: "A4" },
    { rawKind: 11, paperName: "A5", widthHundredthsInch: 583, heightHundredthsInch: 827, kind: "A5" },
    { rawKind: 1, paperName: "Letter", widthHundredthsInch: 850, heightHundredthsInch: 1100, kind: "Letter" },
  ],
  capabilitiesXml: `<?xml version="1.0"?>
<psf:PrintCapabilities xmlns:psf="http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework" xmlns:psk="http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords" xmlns:ns0001="http://example.invalid/printer" xmlns:ns0002="http://example.invalid/media">
  <psf:Feature name="psk:JobInputBin">
    <psf:Option name="psk:AutoSelect">
      <psf:Property name="psk:DisplayName"><psf:Value>Automatically Select</psf:Value></psf:Property>
    </psf:Option>
    <psf:Option name="ns0001:Tray1">
      <psf:Property name="psk:DisplayName"><psf:Value>纸盒 1</psf:Value></psf:Property>
      <psf:ScoredProperty name="ns0002:MediaSizeLoaded"><psf:Value>psk:ISOA4</psf:Value></psf:ScoredProperty>
    </psf:Option>
    <psf:Option name="ns0001:Tray2">
      <psf:Property name="psk:DisplayName"><psf:Value>纸盒 2</psf:Value></psf:Property>
      <psf:ScoredProperty name="ns0002:MediaSizeLoaded"><psf:Value>psk:ISOA5</psf:Value></psf:ScoredProperty>
    </psf:Option>
    <psf:Option name="ns0001:Manual">
      <psf:Property name="psk:DisplayName"><psf:Value>手动送纸</psf:Value></psf:Property>
    </psf:Option>
  </psf:Feature>
</psf:PrintCapabilities>`,
};

function readPdfArtifact(filePath: string): { byteLength: number; hasVectorFont: boolean } {
  const buf = readFileSync(filePath);
  if (buf.length < 8 || buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw Error(`Invalid PDF generated for native print: ${filePath}`);
  }
  return {
    byteLength: buf.length,
    hasVectorFont: buf.includes(Buffer.from("/Font")),
  };
}

export const printTestDriver = {
  capabilitiesByPrinter: {} as Record<string, RawWindowsPrinterCapabilities>,
  capabilityQueries: [] as string[],
  queryGate: undefined as Promise<void> | undefined,
  nativePrints: [] as RecordedNativePrint[],
  hold: false,
  release: undefined as (() => void) | undefined,
  nextOutcome: undefined as NativeWinPrintOutcome | undefined,
  reset() {
    this.capabilitiesByPrinter = {};
    this.capabilityQueries = [];
    this.queryGate = undefined;
    this.nativePrints = [];
    this.hold = false;
    this.release = undefined;
    this.nextOutcome = undefined;
  },
  defaultCapabilities() {
    return defaultCapabilities;
  },
};

/**
 * Test runner injection only. Replaces winSpooler methods before main.cjs runs
 * so NO automated test ever queries Windows Spooler or connects to a physical printer.
 */
export function installPrintTestDriver() {
  const mod = require("../electron-dist/winSpooler.cjs") as {
    winSpooler: {
      queryWindowsPrinterRaw: (deviceName: string) => Promise<RawWindowsPrinterCapabilities>;
      inspectPdfDocument: (
        pdfFile: string,
        password?: string,
        signal?: AbortSignal,
      ) => Promise<PdfInspectResult>;
      executeWindowsPrintJob: (
        payload: NativeWinPrintPayload,
        signal?: AbortSignal,
        options?: { password?: string; metadataDir?: string },
      ) => Promise<NativeWinPrintOutcome>;
      runVectorPrintSelfTest: (signal?: AbortSignal) => Promise<VectorPrintSelfTestResult>;
    };
  };
  const realInspect = mod.winSpooler.inspectPdfDocument;
  mod.winSpooler.queryWindowsPrinterRaw = async (deviceName: string) => {
    printTestDriver.capabilityQueries.push(deviceName);
    await printTestDriver.queryGate;
    return printTestDriver.capabilitiesByPrinter[deviceName] ?? defaultCapabilities;
  };
  mod.winSpooler.executeWindowsPrintJob = async (
    payload: NativeWinPrintPayload,
    signal?: AbortSignal,
    options?: { password?: string; metadataDir?: string },
  ) => {
    if (printTestDriver.hold) {
      await new Promise<void>((resolve) => {
        printTestDriver.release = () => {
          printTestDriver.release = undefined;
          resolve();
        };
      });
    }
    if (signal?.aborted) {
      return { ok: false, cancelled: true, error: "cancelled" };
    }
    const artifact = readPdfArtifact(payload.pdfFile);
    const inspected = await realInspect(payload.pdfFile, options?.password, signal);
    if (signal?.aborted) {
      return { ok: false, cancelled: true, error: "cancelled" };
    }
    if (!inspected.ok || !inspected.pageCount) {
      throw Error(inspected.error || `PDFium failed to inspect native job PDF: ${payload.pdfFile}`);
    }
    const jobDir = options?.metadataDir ?? "";
    const record: RecordedNativePrint = {
      payload: { ...payload, pages: [...payload.pages] },
      jobDir,
      layoutMode: payload.layoutMode,
      pdfByteLength: artifact.byteLength,
      pdfPageCount: inspected.pageCount,
      pdfPages: inspected.pages ?? [],
      hasVectorFont: artifact.hasVectorFont,
      tempDirCleaned: false,
    };
    printTestDriver.nativePrints.push(record);
    // Check temp cleanup after submitNativeWinPrint's finally block runs.
    if (jobDir) {
      queueMicrotask(() => {
        setTimeout(() => {
          record.tempDirCleaned = !existsSync(jobDir);
        }, 20);
      });
    }
    if (printTestDriver.nextOutcome) {
      const outcome = printTestDriver.nextOutcome;
      printTestDriver.nextOutcome = undefined;
      return outcome;
    }
    return {
      ok: true,
      pageCount: payload.pages.length,
      resolvedPaper: payload.paper,
      resolvedPaperKind: payload.paperKind,
      resolvedTray: payload.trayName || payload.tray,
      resolvedTrayKind: payload.trayId || 0,
    };
  };
}
