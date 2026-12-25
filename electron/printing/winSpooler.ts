import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type { PrintScale } from "@shared/printing";
import { writeJobMetadata } from "./printTemp";
import type { RawWindowsPrinterCapabilities } from "./parseCapabilities";

export type NativePrintLayoutMode = "source" | "prebuilt";

export interface NativeWinPrintPayload {
  deviceName: string;
  documentName: string;
  pdfFile: string;
  layoutMode: NativePrintLayoutMode;
  scale: PrintScale;
  marginMm: number;
  pages: number[];
  paper: "A4" | "A3" | "A5" | "A6" | "Letter" | "Legal";
  paperKind: number;
  widthHundredthsInch: number;
  heightHundredthsInch: number;
  landscape: boolean;
  copies: number;
  color: boolean;
  duplex: "simplex" | "longEdge" | "shortEdge";
  tray: string;
  trayId?: number;
  trayName?: string;
}

export interface NativeWinPrintOutcome {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  pageCount?: number;
  resolvedPaper?: string;
  resolvedPaperKind?: number;
  resolvedTray?: string;
  resolvedTrayKind?: number;
}

export interface PdfInspectPageSize {
  widthPt: number;
  heightPt: number;
}

export interface PdfInspectResult {
  ok: boolean;
  pageCount?: number;
  printAllowed?: boolean;
  pages?: PdfInspectPageSize[];
  error?: string;
}

export interface VectorPrintSelfTestResult {
  ok: boolean;
  emfMode?: boolean;
  prebuiltW?: number;
  prebuiltH?: number;
  actualH?: number;
  error?: string;
}

const JSON_MARKER = "---MFB-JSON-START---";

export const QUERY_CAPABILITIES_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$printerName = $env:MFB_PRINTER_NAME
if ([string]::IsNullOrWhiteSpace($printerName)) {
  throw 'Missing printer name'
}
Add-Type -AssemblyName System.Drawing
$settings = New-Object System.Drawing.Printing.PrinterSettings
$settings.PrinterName = $printerName
$isValid = [bool]$settings.IsValid
$sources = @()
$sizes = @()
$supportsColor = $null
$canDuplex = $null
$defaultPaperKind = $null
$xmlText = ''
if ($isValid) {
  try { $supportsColor = [bool]$settings.SupportsColor } catch { $supportsColor = $null }
  try { $canDuplex = [bool]$settings.CanDuplex } catch { $canDuplex = $null }
  try { $defaultPaperKind = [int]$settings.DefaultPageSettings.PaperSize.RawKind } catch { $defaultPaperKind = $null }
  foreach ($src in $settings.PaperSources) {
    $sources += @{
      rawKind = [int]$src.RawKind
      sourceName = [string]$src.SourceName
      kind = [string]$src.Kind
    }
  }
  foreach ($sz in $settings.PaperSizes) {
    $sizes += @{
      rawKind = [int]$sz.RawKind
      paperName = [string]$sz.PaperName
      widthHundredthsInch = [int]$sz.Width
      heightHundredthsInch = [int]$sz.Height
      kind = [string]$sz.Kind
    }
  }
  try {
    Add-Type -AssemblyName System.Printing
    $server = New-Object System.Printing.LocalPrintServer
    try {
      $queue = $server.GetPrintQueue($printerName)
      try {
        $stream = $queue.GetPrintCapabilitiesAsXml()
        if ($null -ne $stream) {
          try {
            $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
            try { $xmlText = $reader.ReadToEnd() } finally { $reader.Dispose() }
          } finally { $stream.Dispose() }
        }
      } finally { $queue.Dispose() }
    } finally { $server.Dispose() }
  } catch {
    $xmlText = ''
  }
}
$out = @{
  isValid = $isValid
  supportsColor = $supportsColor
  canDuplex = $canDuplex
  defaultPaperKind = $defaultPaperKind
  paperSources = $sources
  paperSizes = $sizes
  capabilitiesXml = $xmlText
}
Write-Output '${JSON_MARKER}'
Write-Output ($out | ConvertTo-Json -Depth 5 -Compress)
`;

export function runPowerShellJson<T>(
  script: string,
  envVars: Record<string, string>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(Error("cancelled"));
      return;
    }
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, ...envVars },
      },
    );
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (err?: Error, value?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve(value as T);
    };
    const onAbort = () => {
      try {
        child.kill();
      } catch {
        // Ignore already exited child.
      }
      finish(Error("cancelled"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Ignore already exited child.
      }
      finish(Error("打印机系统命令执行超时。"));
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      if (code !== 0) {
        finish(Error((stderr || stdout || `PowerShell exited with code ${code}`).trim()));
        return;
      }
      const idx = stdout.lastIndexOf(JSON_MARKER);
      if (idx < 0) {
        finish(Error("打印机系统命令未返回有效结果。"));
        return;
      }
      const jsonText = stdout.slice(idx + JSON_MARKER.length).trim();
      try {
        finish(undefined, JSON.parse(jsonText) as T);
      } catch (err) {
        finish(err instanceof Error ? err : Error(String(err)));
      }
    });
  });
}

export function resolveVectorPrintExe(): string {
  const candidates = [
    ...(typeof __dirname === "string"
      ? [
          path.join(__dirname, "print-native", "win-vector-print.exe"),
          path.resolve(__dirname, "../../electron-dist/print-native/win-vector-print.exe"),
        ]
      : []),
    ...(process.resourcesPath
      ? [path.join(process.resourcesPath, "print-native", "win-vector-print.exe")]
      : []),
    path.resolve("electron-dist", "print-native", "win-vector-print.exe"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw Error("缺少 Windows 原生矢量打印组件（win-vector-print.exe）。");
}

function runVectorPrintExe<T>(
  mode: "--print" | "--inspect" | "--selftest",
  inputObj: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(Error("cancelled"));
      return;
    }
    let exePath: string;
    try {
      exePath = resolveVectorPrintExe();
    } catch (err) {
      reject(err instanceof Error ? err : Error(String(err)));
      return;
    }
    const child = spawn(exePath, [mode], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (err?: Error, value?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve(value as T);
    };
    const onAbort = () => {
      try {
        child.kill();
      } catch {
        // Ignore already exited child.
      }
      finish(Error("cancelled"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Ignore already exited child.
      }
      finish(Error("原生矢量打印执行超时。"));
    }, timeoutMs);

    child.stdin.on("error", () => {});
    if (inputObj !== undefined) {
      child.stdin.write(JSON.stringify(inputObj), "utf8");
    }
    child.stdin.end();

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (err) => finish(err));
    child.on("close", (code) => {
      const idx = stdout.lastIndexOf(JSON_MARKER);
      if (idx >= 0) {
        const jsonText = stdout.slice(idx + JSON_MARKER.length).trim();
        try {
          finish(undefined, JSON.parse(jsonText) as T);
          return;
        } catch (err) {
          finish(err instanceof Error ? err : Error(String(err)));
          return;
        }
      }
      finish(
        Error(
          (stderr || stdout || `原生矢量打印退出码 ${code}`).trim(),
        ),
      );
    });
  });
}

async function queryWindowsPrinterRaw(
  deviceName: string,
  signal?: AbortSignal,
): Promise<RawWindowsPrinterCapabilities> {
  if (process.platform !== "win32") {
    return {
      isValid: false,
      supportsColor: null,
      canDuplex: null,
      paperSources: [],
      paperSizes: [],
      error: "仅 Windows 支持检测打印机纸盒与原生能力。",
    };
  }
  const raw = await runPowerShellJson<Partial<RawWindowsPrinterCapabilities>>(
    QUERY_CAPABILITIES_PS,
    { MFB_PRINTER_NAME: deviceName },
    12000,
    signal,
  );
  return {
    isValid: Boolean(raw.isValid),
    supportsColor: typeof raw.supportsColor === "boolean" ? raw.supportsColor : null,
    canDuplex: typeof raw.canDuplex === "boolean" ? raw.canDuplex : null,
    defaultPaperKind: typeof raw.defaultPaperKind === "number" ? raw.defaultPaperKind : undefined,
    paperSources: Array.isArray(raw.paperSources) ? raw.paperSources : [],
    paperSizes: Array.isArray(raw.paperSizes) ? raw.paperSizes : [],
    capabilitiesXml: typeof raw.capabilitiesXml === "string" ? raw.capabilitiesXml : undefined,
  };
}

async function inspectPdfDocument(
  pdfFile: string,
  password?: string,
  signal?: AbortSignal,
): Promise<PdfInspectResult> {
  if (process.platform !== "win32") {
    return { ok: false, error: "仅 Windows 支持原生 PDF 检测。" };
  }
  try {
    return await runVectorPrintExe<PdfInspectResult>(
      "--inspect",
      password ? { pdfFile, password } : { pdfFile },
      30000,
      signal,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

async function executeWindowsPrintJob(
  payload: NativeWinPrintPayload,
  signal?: AbortSignal,
  secrets?: { password?: string },
): Promise<NativeWinPrintOutcome> {
  if (process.platform !== "win32") {
    return { ok: false, error: "仅 Windows 支持原生 DEVMODE 打印提交。" };
  }
  try {
    // Persist only non-sensitive metadata for job diagnostics; password travels strictly via stdin.
    writeJobMetadata(path.dirname(payload.pdfFile), payload);
    const input = secrets?.password
      ? { ...payload, password: secrets.password }
      : payload;
    return await runVectorPrintExe<NativeWinPrintOutcome>(
      "--print",
      input,
      120000,
      signal,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message === "cancelled") return { ok: false, cancelled: true, error: message };
    return { ok: false, error: message };
  }
}

async function runVectorPrintSelfTest(
  signal?: AbortSignal,
): Promise<VectorPrintSelfTestResult> {
  if (process.platform !== "win32") {
    return { ok: false, error: "仅 Windows 支持原生矢量打印自检。" };
  }
  try {
    return await runVectorPrintExe<VectorPrintSelfTestResult>(
      "--selftest",
      undefined,
      15000,
      signal,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

/**
 * Mutable adapter object so automated tests can replace Spooler calls
 * without touching Windows Spooler or any physical printer.
 */
export const winSpooler = {
  queryWindowsPrinterRaw,
  inspectPdfDocument,
  executeWindowsPrintJob,
  runVectorPrintSelfTest,
};
