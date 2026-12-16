import { spawn } from "node:child_process";
import { writeJobMetadata } from "./printTemp";
import path from "node:path";
import type { RawWindowsPrinterCapabilities } from "./parseCapabilities";

export interface NativeWinPrintPayload {
  deviceName: string;
  documentName: string;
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
  pageFiles: string[];
}

export interface NativeWinPrintOutcome {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  resolvedPaper?: string;
  resolvedPaperKind?: number;
  resolvedTray?: string;
  resolvedTrayKind?: number;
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

export const NATIVE_PRINT_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$jobPath = $env:MFB_PRINT_JOB_PATH
if ([string]::IsNullOrWhiteSpace($jobPath) -or -not (Test-Path -LiteralPath $jobPath)) {
  throw 'Missing print job payload file'
}
$job = Get-Content -LiteralPath $jobPath -Raw -Encoding UTF8 | ConvertFrom-Json
Add-Type -AssemblyName System.Drawing
$doc = New-Object System.Drawing.Printing.PrintDocument
try {
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  $doc.OriginAtMargins = $false
  $doc.DocumentName = [string]$job.documentName
  $doc.PrinterSettings.PrinterName = [string]$job.deviceName
  if (-not $doc.PrinterSettings.IsValid) {
    throw "Printer is not valid or unavailable: $($job.deviceName)"
  }
  $selectedPaper = $null
  foreach ($sz in $doc.PrinterSettings.PaperSizes) {
    if ($job.paperKind -gt 0 -and [int]$sz.RawKind -eq [int]$job.paperKind) {
      $selectedPaper = $sz
      break
    }
  }
  if ($null -eq $selectedPaper) {
    $targetName = ([string]$job.paper).Trim().ToLowerInvariant()
    foreach ($sz in $doc.PrinterSettings.PaperSizes) {
      $candidate = ([string]$sz.PaperName).Trim().ToLowerInvariant()
      if ($candidate -eq $targetName -or $candidate -match ('\\b' + [regex]::Escape($targetName) + '\\b')) {
        $selectedPaper = $sz
        break
      }
    }
  }
  if ($null -eq $selectedPaper -and $job.widthHundredthsInch -gt 0 -and $job.heightHundredthsInch -gt 0) {
    foreach ($sz in $doc.PrinterSettings.PaperSizes) {
      $sw = [math]::Min([int]$sz.Width, [int]$sz.Height)
      $sh = [math]::Max([int]$sz.Width, [int]$sz.Height)
      if ([math]::Abs($sw - [int]$job.widthHundredthsInch) -le 15 -and [math]::Abs($sh - [int]$job.heightHundredthsInch) -le 15) {
        $selectedPaper = $sz
        break
      }
    }
  }
  if ($null -eq $selectedPaper) {
    $selectedPaper = New-Object System.Drawing.Printing.PaperSize([string]$job.paper, [int]$job.widthHundredthsInch, [int]$job.heightHundredthsInch)
  }
  $selectedSource = $null
  if ([string]$job.tray -ne 'auto') {
    foreach ($src in $doc.PrinterSettings.PaperSources) {
      if ($null -ne $job.trayId -and [int]$job.trayId -gt 0 -and [int]$src.RawKind -eq [int]$job.trayId) {
        $selectedSource = $src
        break
      }
    }
    if ($null -eq $job.trayId -and -not [string]::IsNullOrWhiteSpace([string]$job.trayName)) {
      $wantTray = ([string]$job.trayName).Trim().ToLowerInvariant()
      foreach ($src in $doc.PrinterSettings.PaperSources) {
        if (([string]$src.SourceName).Trim().ToLowerInvariant() -eq $wantTray) {
          if ($null -ne $selectedSource) { throw 'Ambiguous paper source. Refresh printer settings.' }
          $selectedSource = $src
        }
      }
    }
  }
  if ([string]$job.tray -ne 'auto' -and $null -eq $selectedSource) {
    Write-Output '${JSON_MARKER}'
    Write-Output (@{ok=$false;error='指定纸盒不可用，请刷新后重新选择或使用系统打印对话框。'} | ConvertTo-Json -Compress)
    return
  }
  $doc.PrinterSettings.Copies = [int16]([math]::Max(1, [math]::Min(99, [int]$job.copies)))
  if ($doc.PrinterSettings.CanDuplex) {
    switch ([string]$job.duplex) {
      'longEdge' { $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Vertical }
      'shortEdge' { $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Horizontal }
      default { $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Simplex }
    }
  } else {
    $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Simplex
  }
  $doc.DefaultPageSettings.Color = [bool]$job.color
  $doc.DefaultPageSettings.Landscape = [bool]$job.landscape
  $doc.DefaultPageSettings.PaperSize = $selectedPaper
  if ($null -ne $selectedSource) {
    $doc.DefaultPageSettings.PaperSource = $selectedSource
  }
  $pageFiles = @($job.pageFiles)
  $script:pageIndex = 0
  $doc.add_QueryPageSettings({
    param($sender, $e)
    $e.PageSettings.PaperSize = $selectedPaper
    if ($null -ne $selectedSource) {
      $e.PageSettings.PaperSource = $selectedSource
    }
    $e.PageSettings.Landscape = [bool]$job.landscape
    $e.PageSettings.Color = [bool]$job.color
  })
  $doc.add_PrintPage({
    param($sender, $e)
    $file = [string]$pageFiles[$script:pageIndex]
    $img = [System.Drawing.Image]::FromFile($file)
    try {
      $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $x = -[single]$e.PageSettings.HardMarginX
      $y = -[single]$e.PageSettings.HardMarginY
      $w = [single]$e.PageBounds.Width
      $h = [single]$e.PageBounds.Height
      $e.Graphics.DrawImage($img, $x, $y, $w, $h)
    } finally {
      $img.Dispose()
    }
    $script:pageIndex++
    $e.HasMorePages = ($script:pageIndex -lt $pageFiles.Count)
  })
  $doc.Print()
  $out = @{
    ok = $true
    resolvedPaper = [string]$selectedPaper.PaperName
    resolvedPaperKind = [int]$selectedPaper.RawKind
    resolvedTray = if ($null -ne $selectedSource) { [string]$selectedSource.SourceName } else { 'auto' }
    resolvedTrayKind = if ($null -ne $selectedSource) { [int]$selectedSource.RawKind } else { 0 }
  }
  Write-Output '${JSON_MARKER}'
  Write-Output ($out | ConvertTo-Json -Depth 4 -Compress)
} finally {
  $doc.Dispose()
}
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

async function executeWindowsPrintJob(
  payload: NativeWinPrintPayload,
  signal?: AbortSignal,
): Promise<NativeWinPrintOutcome> {
  if (process.platform !== "win32") {
    return { ok: false, error: "仅 Windows 支持原生 DEVMODE 打印提交。" };
  }
  try {
    const jobPath = writeJobMetadata(path.dirname(payload.pageFiles[0]),payload);
    return await runPowerShellJson<NativeWinPrintOutcome>(
      NATIVE_PRINT_PS,
      { MFB_PRINT_JOB_PATH: jobPath },
      120000,
      signal,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message === "cancelled") return { ok: false, cancelled: true, error: message };
    return { ok: false, error: message };
  }
}

/**
 * Mutable adapter object so automated tests can replace Spooler calls
 * without touching Windows Spooler or any physical printer.
 */
export const winSpooler = {
  queryWindowsPrinterRaw,
  executeWindowsPrintJob,
};
