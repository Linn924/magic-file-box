import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

export const PDFIUM_TAG = "chromium/8230";
export const PDFIUM_URL =
  "https://github.com/bblanchon/pdfium-binaries/releases/download/chromium/8230/pdfium-win-x64.tgz";
export const PDFIUM_SHA256 =
  "87e9e231c61305fb571cd18e2fa19f9d95a2f3604bd2214a82153da9bfaebdfa";

const VENDOR_DIR = path.resolve("work/vendor/pdfium-chromium-8230");
const OUT_DIR = path.resolve("electron-dist/print-native");
const CS_SOURCE = path.resolve("electron/printing/winVectorPrint.cs");
const SELF_SCRIPT = path.resolve("scripts/build-print-native.ts");
const CSC_EXE =
  "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe";
const SYSTEM_PRINTING_DLL =
  "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF\\System.Printing.dll";
const REACH_FRAMEWORK_DLL =
  "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF\\ReachFramework.dll";

const REQUIRED_ENTRIES = new Map<string, string>([
  ["bin/pdfium.dll", "bin/pdfium.dll"],
  ["LICENSE", "LICENSE"],
  ["include/fpdfview.h", "include/fpdfview.h"],
]);

function readTarString(buf: Buffer, start: number, len: number): string {
  const slice = buf.subarray(start, start + len);
  const nul = slice.indexOf(0);
  return slice.subarray(0, nul >= 0 ? nul : slice.length).toString("utf8");
}

function readTarSize(buf: Buffer, start: number, len: number): number {
  const first = buf[start] ?? 0;
  if ((first & 0x80) !== 0) {
    // POSIX base-256 size encoding
    let size = 0;
    for (let i = 1; i < len; i++) {
      size = size * 256 + (buf[start + i] ?? 0);
    }
    return size;
  }
  const raw = readTarString(buf, start, len).trim();
  return raw ? parseInt(raw, 8) : 0;
}

function parsePaxPath(data: Buffer): string | undefined {
  const text = data.toString("utf8");
  for (const line of text.split("\n")) {
    const eq = line.indexOf("=");
    if (eq > 0) {
      const rest = line.slice(0, eq);
      const sp = rest.indexOf(" ");
      const key = sp >= 0 ? rest.slice(sp + 1) : rest;
      if (key === "path") return line.slice(eq + 1);
    }
  }
  return undefined;
}

function extractTarEntries(tar: Buffer, targetDir: string) {
  let offset = 0;
  let nextLongName: string | undefined;
  let nextPaxPath: string | undefined;
  const extracted = new Set<string>();

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((b) => b === 0)) break;

    const size = readTarSize(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 0);
    const rawName = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    let entryName = prefix ? `${prefix}/${rawName}` : rawName;
    if (nextPaxPath) {
      entryName = nextPaxPath;
      nextPaxPath = undefined;
    } else if (nextLongName) {
      entryName = nextLongName;
      nextLongName = undefined;
    }

    const paddedSize = Math.ceil(size / 512) * 512;
    const data = tar.subarray(offset, offset + size);
    offset += paddedSize;

    if (typeFlag === "L") {
      const nul = data.indexOf(0);
      nextLongName = data.subarray(0, nul >= 0 ? nul : data.length).toString("utf8");
      continue;
    }
    if (typeFlag === "x") {
      nextPaxPath = parsePaxPath(data);
      continue;
    }
    if (typeFlag !== "0" && typeFlag !== "\0") continue;

    const normalized = entryName.replaceAll("\\", "/").replace(/^\.\//, "");
    const relOut = REQUIRED_ENTRIES.get(normalized);
    if (!relOut) continue;

    const outPath = path.resolve(targetDir, relOut);
    if (!outPath.startsWith(targetDir + path.sep)) {
      throw Error(`Unsafe archive entry path: ${normalized}`);
    }
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, data);
    extracted.add(relOut);
  }

  for (const rel of REQUIRED_ENTRIES.values()) {
    if (!extracted.has(rel)) {
      throw Error(`PDFium archive missing required entry: ${rel}`);
    }
  }
}

export async function ensurePdfium(): Promise<{
  dllPath: string;
  licensePath: string;
  headerPath: string;
}> {
  const dllPath = path.join(VENDOR_DIR, "bin", "pdfium.dll");
  const licensePath = path.join(VENDOR_DIR, "LICENSE");
  const headerPath = path.join(VENDOR_DIR, "include", "fpdfview.h");
  const stampPath = path.join(VENDOR_DIR, ".sha256");

  if (
    existsSync(dllPath) &&
    existsSync(licensePath) &&
    existsSync(headerPath) &&
    existsSync(stampPath) &&
    readFileSync(stampPath, "utf8").trim() === PDFIUM_SHA256
  ) {
    return { dllPath, licensePath, headerPath };
  }

  mkdirSync(VENDOR_DIR, { recursive: true });
  const tmpTgz = path.join(VENDOR_DIR, "pdfium-win-x64.tgz.tmp");
  try {
    console.log(`Downloading PDFium ${PDFIUM_TAG} from ${PDFIUM_URL} ...`);
    const res = await fetch(PDFIUM_URL, { redirect: "follow" });
    if (!res.ok) {
      throw Error(`Failed to download PDFium (${res.status} ${res.statusText})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(tmpTgz, buf);
    const actualSha = createHash("sha256").update(buf).digest("hex");
    if (actualSha !== PDFIUM_SHA256) {
      throw Error(
        `PDFium SHA256 mismatch! Expected ${PDFIUM_SHA256}, got ${actualSha}`,
      );
    }
    const tar = gunzipSync(buf);
    extractTarEntries(tar, VENDOR_DIR);
    writeFileSync(stampPath, PDFIUM_SHA256 + "\n", "utf8");
    console.log(`Verified PDFium ${PDFIUM_TAG} SHA256: ${actualSha}`);
  } finally {
    rmSync(tmpTgz, { force: true });
  }

  return { dllPath, licensePath, headerPath };
}

function filesDiffer(src: string, dest: string): boolean {
  if (!existsSync(dest)) return true;
  const s1 = statSync(src);
  const s2 = statSync(dest);
  return s1.size !== s2.size || !readFileSync(src).equals(readFileSync(dest));
}

export async function buildPrintNative(): Promise<void> {
  if (process.platform !== "win32") return;
  const { dllPath, licensePath } = await ensurePdfium();

  if (!existsSync(CSC_EXE)) {
    throw Error(`Missing Windows .NET C# compiler: ${CSC_EXE}`);
  }
  if (!existsSync(SYSTEM_PRINTING_DLL) || !existsSync(REACH_FRAMEWORK_DLL)) {
    throw Error("Missing Windows .NET WPF System.Printing assemblies.");
  }
  if (!existsSync(CS_SOURCE)) {
    throw Error(`Missing native vector print source: ${CS_SOURCE}`);
  }

  mkdirSync(OUT_DIR, { recursive: true });
  const exeOut = path.join(OUT_DIR, "win-vector-print.exe");
  const dllOut = path.join(OUT_DIR, "pdfium.dll");
  const licenseOut = path.join(OUT_DIR, "PDFIUM-LICENSE.txt");

  const needsCompile =
    !existsSync(exeOut) ||
    statSync(exeOut).mtimeMs <
      Math.max(statSync(CS_SOURCE).mtimeMs, statSync(SELF_SCRIPT).mtimeMs);

  if (needsCompile) {
    const result = spawnSync(
      CSC_EXE,
      [
        "/nologo",
        "/target:exe",
        "/platform:x64",
        "/optimize+",
        `/out:${exeOut}`,
        "/r:System.dll",
        "/r:System.Drawing.dll",
        "/r:System.Web.Extensions.dll",
        `/r:${SYSTEM_PRINTING_DLL}`,
        `/r:${REACH_FRAMEWORK_DLL}`,
        CS_SOURCE,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    if (result.status !== 0) {
      throw Error(
        `csc.exe failed (${result.status}): ${(result.stdout || "") + (result.stderr || "")}`,
      );
    }
  }

  if (filesDiffer(dllPath, dllOut)) copyFileSync(dllPath, dllOut);
  if (filesDiffer(licensePath, licenseOut)) copyFileSync(licensePath, licenseOut);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const fn = process.argv.includes("--ensure-only")
    ? ensurePdfium
    : buildPrintNative;
  fn().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
