import assert from "node:assert/strict";
import {existsSync,mkdtempSync,writeFileSync,unlinkSync,rmdirSync} from "node:fs";
import path from "node:path";
import os from "node:os";
import {PrintTemp,chargePage,MAX_JOB_BYTES,writeJobMetadata} from "../electron/printing/printTemp";
import { spawnSync } from "node:child_process";
import {
  isVirtualPrinterName,
  paperSupportHint,
  printDefaults,
  validatePrintOptions,
  type PrinterCapabilities,
} from "@shared/printing";
import {
  parseWindowsCapabilities,
  normalizePrintSchemaPaper,
  matchStandardPaper,
} from "../electron/printing/parseCapabilities";
import { buildNativeWinPrintPayload } from "../electron/printing/nativePayload";
import {
  QUERY_CAPABILITIES_PS,
  resolveVectorPrintExe,
  runPowerShellJson,
  winSpooler,
} from "../electron/printing/winSpooler";

// 1. Schema normalization & paper matching
assert.equal(normalizePrintSchemaPaper("psk:ISOA5"), "A5");
assert.equal(normalizePrintSchemaPaper("psk:ISOA4"), "A4");
assert.equal(normalizePrintSchemaPaper("ns0001:NorthAmericaLetter"), "Letter");
assert.equal(
  matchStandardPaper({
    rawKind: 11,
    paperName: "A5 Custom",
    widthHundredthsInch: 583,
    heightHundredthsInch: 827,
  }),
  "A5",
);
assert.equal(
  matchStandardPaper({
    rawKind: 256,
    paperName: "A5",
    widthHundredthsInch: 583,
    heightHundredthsInch: 827,
  }),
  "A5",
);

// 2. IPP MFP capabilities with Tray1=A4, Tray2=A5, Manual
const ippCaps = parseWindowsCapabilities("Office MFP", {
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
    { rawKind: 8, paperName: "A3", widthHundredthsInch: 1169, heightHundredthsInch: 1654 },
    { rawKind: 9, paperName: "A4", widthHundredthsInch: 827, heightHundredthsInch: 1169 },
    { rawKind: 11, paperName: "A5", widthHundredthsInch: 583, heightHundredthsInch: 827 },
  ],
  capabilitiesXml: `<?xml version="1.0"?>
<psf:PrintCapabilities xmlns:psf="http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework" xmlns:psk="http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords" xmlns:ns0001="http://example.invalid/p" xmlns:ns0002="http://example.invalid/m">
  <psf:Feature name="psk:JobInputBin">
    <psf:Option name="psk:AutoSelect"><psf:Property name="psk:DisplayName"><psf:Value>Automatically Select</psf:Value></psf:Property></psf:Option>
    <psf:Option name="ns0001:Tray1"><psf:Property name="psk:DisplayName"><psf:Value>纸盒 1</psf:Value></psf:Property><psf:ScoredProperty name="ns0002:MediaSizeLoaded"><psf:Value>psk:ISOA4</psf:Value></psf:ScoredProperty></psf:Option>
    <psf:Option name="ns0001:Tray2"><psf:Property name="psk:DisplayName"><psf:Value>纸盒 2</psf:Value></psf:Property><psf:ScoredProperty name="ns0002:MediaSizeLoaded"><psf:Value>psk:ISOA5</psf:Value></psf:ScoredProperty></psf:Option>
    <psf:Option name="ns0001:Manual"><psf:Property name="psk:DisplayName"><psf:Value>手动送纸</psf:Value></psf:Property></psf:Option>
  </psf:Feature>
</psf:PrintCapabilities>`,
});
assert.equal(ippCaps.source, "windows");
assert.equal(ippCaps.color, true);
assert.equal(ippCaps.duplex, true);
assert.equal(ippCaps.defaultPaper, "A4");
assert.equal(ippCaps.trays.length, 4);
assert.equal(ippCaps.trays[0]!.key, "auto");
assert.equal(ippCaps.trays[1]!.key, "bin:259");
assert.equal(ippCaps.trays[1]!.loadedPaper, "A4");
assert.equal(ippCaps.trays[2]!.key, "bin:258");
assert.equal(ippCaps.trays[2]!.loadedPaper, "A5");
assert.equal(ippCaps.trays[3]!.name, "手动送纸");
assert.equal(ippCaps.trays[3]!.loadedPaper, undefined);

// 3. Malformed XML must never throw
const malformed = parseWindowsCapabilities("Legacy", {
  isValid: true,
  supportsColor: false,
  canDuplex: false,
  paperSources: [{ rawKind: 1, sourceName: "Upper", kind: "Upper" }],
  paperSizes: [{ rawKind: 9, paperName: "A4", widthHundredthsInch: 827, heightHundredthsInch: 1169 }],
  capabilitiesXml: "<psf:PrintCapabilities><broken",
});
assert.equal(malformed.source, "windows");
assert.equal(malformed.trays.length, 2);
assert.equal(malformed.color, false);
assert.equal(malformed.duplex, false);

// 4. validatePrintOptions with tray & useSystemDialog
const valid = validatePrintOptions({
  ...printDefaults,
  deviceName: "Office MFP",
  tray: "bin:258",
  useSystemDialog: true,
});
assert.equal(valid.tray, "bin:258");
assert.equal(valid.useSystemDialog, true);
assert.throws(() =>
  validatePrintOptions({
    ...printDefaults,
    deviceName: "Office MFP",
    tray: "bad tray; rm -rf",
  }),
);
assert.throws(() =>
  validatePrintOptions({
    ...printDefaults,
    deviceName: "Office MFP",
    useSystemDialog: "yes" as never,
  }),
);

// 5. Smart paperSupportHint with real Windows capabilities
const mismatch = paperSupportHint("A5", { name: "Office MFP" }, ippCaps, "bin:259");
assert.equal(mismatch?.level, "warn");
assert.match(mismatch?.text || "", /纸盒 2/);

const autoA5 = paperSupportHint("A5", { name: "Office MFP" }, ippCaps, "auto");
assert.equal(autoA5?.level, "info");
assert.match(autoA5?.text || "", /纸盒 2/);

const unsupported = paperSupportHint("A6", { name: "Office MFP" }, ippCaps, "auto");
assert.equal(unsupported?.level, "warn");
assert.match(unsupported?.text || "", /未报告支持 A6/);

const allA4Caps: PrinterCapabilities = {
  ...ippCaps,
  trays: [
    ippCaps.trays[0]!,
    { id: 259, key: "bin:259", name: "纸盒 1", loadedPaper: "A4" },
    { id: 258, key: "bin:258", name: "纸盒 2", loadedPaper: "A4" },
  ],
};
const missingA5Loaded = paperSupportHint("A5", { name: "Office MFP" }, allA4Caps, "auto");
assert.equal(missingA5Loaded?.level, "warn");
assert.match(missingA5Loaded?.text || "", /未见已装 A5/);

// 6. Native Windows payload assembly (portrait dimensions even when landscape=true)
const payload = buildNativeWinPrintPayload(
  {
    ...printDefaults,
    deviceName: "Office MFP",
    paper: "A5",
    landscape: true,
    tray: "bin:258",
    copies: 2,
    duplex: "longEdge",
  },
  "测试文档.pdf",
  { pdfFile: "C:\\temp\\document.pdf", layoutMode: "source", pages: [1, 2] },
  ippCaps,
);
assert.equal(payload.paperKind, 11);
assert.equal(payload.trayId, 258);
assert.equal(payload.trayName, "纸盒 2");
assert.equal(payload.landscape, true);
assert.equal(payload.layoutMode, "source");
assert.equal(payload.marginMm, 10);
assert.equal(payload.scale, "fit");
assert.deepEqual(payload.pages, [1, 2]);
assert.equal(payload.widthHundredthsInch, 583);
assert.equal(payload.heightHundredthsInch, 827);
assert.equal(payload.copies, 2);

const autoPayload = buildNativeWinPrintPayload(
  { ...printDefaults, deviceName: "Office MFP", paper: "A4", tray: "auto" },
  "doc.pdf",
  { pdfFile: "C:\\temp\\doc.pdf", layoutMode: "prebuilt", pages: [1] },
  ippCaps,
);
assert.equal(autoPayload.paperKind, 9);
assert.equal(autoPayload.trayId, 259);
assert.equal(autoPayload.layoutMode, "prebuilt");
assert.equal(autoPayload.marginMm, 0);
const a5 = {...printDefaults,deviceName:"Office MFP",paper:"A5" as const};
const resolveTray = (caps:PrinterCapabilities, tray="auto") =>
  buildNativeWinPrintPayload({...a5,tray},"test.pdf",{pdfFile:"test.pdf",layoutMode:"source",pages:[1]},caps);
assert.equal(resolveTray(ippCaps).trayId,258);
assert.equal(resolveTray({...ippCaps,trays:[...ippCaps.trays,{key:"bin:42",id:42,name:"备用",loadedPaper:"A5"}]}).trayId,undefined);
assert.equal(resolveTray({...ippCaps,trays:[]}).trayId,undefined);
assert.throws(()=>resolveTray(ippCaps,"bin:42"),/失效/);
assert.throws(()=>resolveTray({...ippCaps,deviceName:"Other"},"bin:258"),/失效/);
assert.throws(()=>resolveTray(ippCaps,"bin:259"),/不一致/);
assert.throws(()=>resolveTray(allA4Caps),/没有检测/);

// 6b. Virtual printer heuristic
const mib=1024*1024;
let used=0;
for(let i=0;i<7;i++)used=chargePage(used,32*mib);
used=chargePage(used,30*mib);
assert.equal(used,MAX_JOB_BYTES-2*mib);
assert.throws(()=>chargePage(used,1),/容量/);
assert.throws(()=>chargePage(0,32*mib+1),/容量/);
const root=mkdtempSync(path.join(os.tmpdir(),"mfb-unit-"));
const temp=new PrintTemp(root);
const orphan=temp.create();
const pdfDoc=path.join(orphan,"document.pdf");
const image=path.join(orphan,"page-0000.png");
writeFileSync(pdfDoc,"%PDF-1.4\n");
writeFileSync(image,"test");
assert.throws(()=>writeJobMetadata(orphan,"x".repeat(2*mib)),/容量/);
const meta=writeJobMetadata(orphan,{test:true});
const unrelated=path.join(root,"other.txt");
writeFileSync(unrelated,"keep");
new PrintTemp(root).recover();
assert.ok(!existsSync(pdfDoc)&&!existsSync(image)&&!existsSync(meta)&&!existsSync(orphan));
assert.ok(existsSync(unrelated));
unlinkSync(unrelated);
rmdirSync(root);
console.log("PASS unique, ambiguous, unknown, conflicting and missing trays, print budget and orphan recovery");
for (const name of [
  "Microsoft Print to PDF",
  "导出为WPS PDF",
  "OneNote (Desktop)",
  "Fax",
  "Microsoft XPS Document Writer",
]) {
  assert.equal(isVirtualPrinterName(name), true, `Expected virtual: ${name}`);
}
for (const name of [
  "ApeosPort C2560",
  "test-printer",
  "mono-printer",
  "nonpdf-test-printer",
]) {
  assert.equal(isVirtualPrinterName(name), false, `Expected physical: ${name}`);
}

// 7. Native PDFium vector helper self-test & PowerShell capability AST check (ZERO printer contact)
if (process.platform === "win32") {
  assert.ok(existsSync(resolveVectorPrintExe()), "win-vector-print.exe must be built");
  const selfTest = await winSpooler.runVectorPrintSelfTest();
  assert.equal(selfTest.ok, true, selfTest.error);
  assert.equal(selfTest.emfMode, true);
  assert.ok((selfTest.prebuiltW || 0) > (selfTest.prebuiltH || 0));
  assert.ok((selfTest.actualH || 0) > 6900);

  const inspected = await winSpooler.inspectPdfDocument(path.resolve("work/fixtures/document.pdf"));
  assert.equal(inspected.ok, true, inspected.error);
  assert.equal(inspected.pageCount, 2);
  assert.equal(inspected.printAllowed, true);
  assert.equal(inspected.pages?.length, 2);

  const missingPdf = await winSpooler.inspectPdfDocument(path.resolve("work/fixtures/does-not-exist.pdf"));
  assert.equal(missingPdf.ok, false);

  const check = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $code = [Console]::In.ReadToEnd(); $errors = $null; $tokens = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($code, [ref]$tokens, [ref]$errors); if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.ToString() }; exit 1 }",
    ],
    {
      input: QUERY_CAPABILITIES_PS,
      encoding: "utf8",
      windowsHide: true,
    },
  );
  assert.equal(
    check.status,
    0,
    `QUERY_CAPABILITIES_PS syntax error: ${check.stderr || check.stdout}`,
  );
  const echoScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$val = $env:MFB_TEST_NAME
if (-not [string]::IsNullOrEmpty($val)) {
  $out = @{ ok = $true; echo = $val }
  Write-Output '---MFB-JSON-START---'
  Write-Output ($out | ConvertTo-Json -Compress)
}
`;
  const echo = await runPowerShellJson<{ ok: boolean; echo: string }>(
    echoScript,
    { MFB_TEST_NAME: "纸盒测试 A5" },
    10000,
  );
  assert.deepEqual(echo, { ok: true, echo: "纸盒测试 A5" });
}

console.log(
  "PASS unit: printer capabilities parser, vector print self-test, tray hints, native payload, and PowerShell AST syntax",
);
