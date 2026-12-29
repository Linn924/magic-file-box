import assert from "node:assert/strict";
import {APP_NAME,DISPLAY_NAME,EXECUTABLE_NAME,INSTALLER_PREFIX} from '@shared/branding';
import {applicationProfile} from '../electron/settings/profile';
import {preparePreviewFile,loadPreparedFile} from '../electron/files';
import {resolve} from 'node:path';
const lazyText=await preparePreviewFile(resolve('work/fixtures/text.txt'));
assert.equal(lazyText.bytes.byteLength,0,'a chosen file should not occupy byte memory before preview');
const openedText=await loadPreparedFile(lazyText);
assert.equal(openedText.id,lazyText.id);
assert.ok(openedText.bytes.byteLength>0,'opening the active tab should load the content');
assert.equal(lazyText.bytes.byteLength,0,'metadata must not retain the loaded copy');
import { previewError } from '@shared/previewError';
assert.match(previewError({name:'PasswordException'}, 'PDF'), /密码保护/);
assert.match(previewError({code:'ENOENT'}, '文件'), /移动或删除/);
assert.match(previewError({code:'EACCES'}, '文件'), /权限/);
assert.match(previewError({name:'InvalidPDFException'}, 'PDF'), /损坏/);
assert.ok(!previewError(new Error('secret-path'), 'Word').includes('secret-path'));
import {
  paperSize,
  selectedPages,
  printDefaults,
  validatePrintOptions,
  applyPageOrder,
  printScaleFactor,
  paperSupportHint,
  sheetGroups,
  nupGrid,
  isPrintableFile,
} from "@shared/printing";
import { pdfRasterPlan } from '@/modules/pdf/printing/rasterPlan';
import { fitScale } from "@/utils/fit";
assert.deepEqual(paperSize({ ...printDefaults, paper: "A5" }), {
  width: 148,
  height: 210,
});
assert.equal(paperSupportHint("A4"), null);
assert.ok(paperSupportHint("A5")?.text.includes("A5"));
assert.equal(
  paperSupportHint("A5", { name: "Microsoft Print to PDF" })?.level,
  "warn",
);
assert.ok(
  paperSupportHint("A3", { name: "Office Laser" })?.text.includes("A3"),
);
assert.deepEqual(
  paperSize({ ...printDefaults, paper: "A5", landscape: true }),
  { width: 210, height: 148 },
);
assert.deepEqual(selectedPages("1-3,2,5", 5), [1, 2, 3, 5]);
assert.throws(() => selectedPages("6", 5));
assert.deepEqual(applyPageOrder([1, 2, 3, 4], "reverse"), [4, 3, 2, 1]);
assert.deepEqual(applyPageOrder([1, 2, 3, 4], "odd"), [1, 3]);
assert.deepEqual(applyPageOrder([1, 2, 3, 4], "even"), [2, 4]);
assert.deepEqual(sheetGroups([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
assert.deepEqual(sheetGroups([1, 2, 3, 4, 5], 4), [[1, 2, 3, 4], [5]]);
assert.deepEqual(nupGrid(1, false), { cols: 1, rows: 1 });
assert.deepEqual(nupGrid(2, false), { cols: 1, rows: 2 });
assert.deepEqual(nupGrid(2, true), { cols: 2, rows: 1 });
assert.deepEqual(nupGrid(4, false), { cols: 2, rows: 2 });
assert.equal(isPrintableFile({ ext: "pdf", name: "a.pdf" }), true);
assert.equal(isPrintableFile({ ext: "pdf", name: "big.pdf", source: { kind: "pdf", size: 20_000_000 } }), true);
assert.equal(isPrintableFile({ ext: "xlsx", name: "big.xlsx", source: { kind: "xlsx", size: 30_000_000 } }), false);
assert.equal(isPrintableFile({ ext: "md", name: "notes.md" }), true);
assert.equal(isPrintableFile({ ext: "xlsx", name: "book.xlsx" }), true);
assert.equal(isPrintableFile({ ext: "txt", name: "raw.txt" }), true);
assert.equal(isPrintableFile({ ext: "doc", name: "old.doc" }), false);
assert.equal(isPrintableFile({ ext: "pptx", name: "deck.pptx" }), false);
assert.equal(
  isPrintableFile({ ext: "conf", name: "nginx.conf" }, [{ pattern: "*.conf", lang: "ini" }]),
  true,
);
assert.equal(
  validatePrintOptions({ ...printDefaults, deviceName: "printer", pagesPerSheet: 2 }).pagesPerSheet,
  2,
);
assert.throws(() =>
  validatePrintOptions({ ...printDefaults, deviceName: "printer", pagesPerSheet: 3 as never }),
);
assert.equal(
  printScaleFactor({ width: 72, height: 72 }, { width: 210, height: 297 }, "actual"),
  1,
);
assert.ok(
  printScaleFactor({ width: 720, height: 720 }, { width: 148, height: 210 }, "shrink") < 1,
);
assert.throws(() =>
  validatePrintOptions({ ...printDefaults, deviceName: "printer", copies: 0 }),
);
assert.throws(() =>
  validatePrintOptions({
    ...printDefaults,
    deviceName: "p",
    scale: "bogus" as never,
  }),
);
assert.equal(fitScale(100, 200, 400, 400, "width"), 4);
assert.equal(fitScale(100, 200, 400, 400, "page"), 2);
import { defaults, normalizeSettings, extensions } from "@shared/contracts";
import { readFileSync } from "node:fs";
import { clampZoom } from "@/utils/zoom";
import { fileArguments, retainPreparedFiles, releasePreparedReference, preparedFileCount } from "../electron/files";
assert.equal(clampZoom(1), 25);
assert.equal(clampZoom(1000), 400);
assert.equal(clampZoom(137.4), 137);
assert.deepEqual(normalizeSettings({}), defaults);
assert.deepEqual(normalizeSettings({openHomeAction:'ask',closeAction:'ask',multiFileMode:'ask',printEntry:'all',notificationDuration:'always'} as never),defaults);
assert.equal(defaults.openHomeAction,'keep');
assert.equal(defaults.closeAction,'tray');
assert.equal(defaults.multiFileMode,'tabs');
assert.equal(normalizeSettings({openHomeAction:'tray'}).openHomeAction, 'tray');
assert.equal(normalizeSettings({openHomeAction:'keep'}).openHomeAction, 'keep');
assert.equal(normalizeSettings({openHomeAction:'quit' as never}).openHomeAction, 'keep');
assert.equal(normalizeSettings({openHomeAction:null as never}, {...defaults,openHomeAction:'keep'}).openHomeAction, 'keep');
assert.equal(normalizeSettings({ defaultZoom: NaN }).defaultZoom, 100);
assert.equal(normalizeSettings({ defaultZoom: 0 }).defaultZoom, 25);
assert.equal(normalizeSettings({ theme: "dark" }).theme, "dark");
assert.equal(normalizeSettings({}).softDarkPaper, true);
assert.equal(normalizeSettings({ softDarkPaper: false }).softDarkPaper, false);
assert.equal(normalizeSettings({ softDarkPaper: "yes" as never }).softDarkPaper, true);
assert.equal(normalizeSettings({ softDarkPaper: null as never }, { ...defaults, softDarkPaper: false }).softDarkPaper, false);
assert.equal(
  "filePath" in normalizeSettings({ filePath: "secret" } as never),
  false,
);
assert.deepEqual(
  fileArguments([
    "--flag",
    "https://example.com/file.pdf",
    "C:\\data\\中文.pdf",
  ]),
  ["C:\\data\\中文.pdf"],
);
console.log(
  "PASS unit: zoom boundaries, settings validation, preference whitelist, command-line paths",
);
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
mkdirSync('.test-build',{recursive:true});
const sourceSample=path.resolve('.test-build/source-read.txt');
writeFileSync(sourceSample,'local read sample\n'.repeat(50000));
const countBefore=preparedFileCount();
const metadata=await preparePreviewFile(sourceSample);retainPreparedFiles(1,[metadata]);retainPreparedFiles(2,[metadata]);
const [read1,read2]=await Promise.all([loadPreparedFile(metadata),loadPreparedFile(metadata)]);
assert.equal(read1.bytes,read2.bytes,'concurrent readers must share the filesystem read result');
assert.equal(read1.bytes.byteOffset,0);assert.equal(read1.bytes.buffer.byteLength,read1.bytes.byteLength,'IPC bytes must not include pooled buffer padding');
releasePreparedReference(1,metadata.id);assert.equal(preparedFileCount(),countBefore+1,'print/session owner keeps source valid');
releasePreparedReference(2,metadata.id);assert.equal(preparedFileCount(),countBefore);
assert.ok((await loadPreparedFile(metadata)).error.includes('关闭'));
const closing=await preparePreviewFile(sourceSample);retainPreparedFiles(3,[closing]);
const pendingRead=loadPreparedFile(closing);releasePreparedReference(3,closing.id);
assert.ok((await pendingRead).error.includes('关闭'),'closed file must not refill bytes');
assert.equal(preparedFileCount(),countBefore);
const cancellable=await preparePreviewFile(sourceSample);retainPreparedFiles(4,[cancellable]);
const firstController=new AbortController(),secondController=new AbortController();
const cancelledReader=loadPreparedFile(cancellable,firstController.signal);
const retainedReader=loadPreparedFile(cancellable,secondController.signal);
const rejection=assert.rejects(cancelledReader,{name:'AbortError'});
firstController.abort();await rejection;
assert.ok((await retainedReader).bytes.byteLength>0,'cancelling one reader must not abort another consumer');
const lastController=new AbortController();
const lastReader=loadPreparedFile(cancellable,lastController.signal);
const lastRejection=assert.rejects(lastReader,{name:'AbortError'});
lastController.abort();await lastRejection;
assert.ok((await loadPreparedFile(cancellable)).bytes.byteLength>0,'retry must not attach to a cancelled read');
releasePreparedReference(4,cancellable.id);unlinkSync(sourceSample);
console.log('PASS file read single flight, source ownership and closing during read');
console.log('PASS read cancellation preserves shared consumers and permits a fresh retry');
const associations = readFileSync("electron-dist/associations.nsh", "utf8");
const originalProfile=path.join('profile-root','file-preview'),displayProfile=path.join('profile-root','File Preview');
assert.equal(applicationProfile('profile-root',()=>false),originalProfile);
assert.equal(applicationProfile('profile-root',file=>file===path.join(originalProfile,'preferences.json')),originalProfile);
assert.equal(applicationProfile('profile-root',file=>file===path.join(displayProfile,'preferences.json')),displayProfile);
const product=JSON.parse(readFileSync('package.json','utf8'));
assert.equal(product.build.productName,APP_NAME);assert.equal(EXECUTABLE_NAME,APP_NAME+'.exe');assert.equal(DISPLAY_NAME,'魔法文件匣');
assert.ok(product.build.nsis.artifactName.startsWith(INSTALLER_PREFIX+'-Setup-'));
assert.ok(associations.includes('Applications\\'+EXECUTABLE_NAME));
const crop=pdfRasterPlan({width:595,height:842},{width:148,height:210},'actual',150);
assert.equal(crop.scale,150/72);
assert.ok(crop.widthMm<=148&&crop.heightMm<=210);
assert.ok(crop.transform[4]<0&&crop.transform[5]<0);
const enormous=pdfRasterPlan({width:595,height:1e9},{width:210,height:297},'actual',150);
assert.ok(
  enormous.width * enormous.height <=
    Math.ceil((210 * 150) / 25.4) * Math.ceil((297 * 150) / 25.4),
  'huge original pages must rasterize only the printable crop',
);
console.log('PASS actual-size PDF crop preserves scale with bounded print raster');
for (const ext of extensions)
  assert.ok(
    associations.includes(`Software\\Classes\\.${ext}\\OpenWithProgids`),
  );
assert.ok(!associations.includes("UserChoice"));
assert.ok(
  !/WriteRegStr[^\n]+"Software\\Classes\\\.[^"\\]+"/.test(associations),
);
assert.ok(associations.includes('"%1"'));
console.log(
  "PASS installer: Open With supports all formats and preserves default associations",
);
import {
  extractXmlSlideText,
  searchSlides,
} from "@/modules/ppt/core/meta";
const sampleSlideXml =
  '<p:sld><p:cSld><p:spTree>' +
  '<p:sp><p:txBody><a:p><a:r><a:t>Slide Alpha &amp; Beta</a:t></a:r></a:p></p:txBody></p:sp>' +
  '</p:spTree></p:cSld></p:sld>';
assert.equal(extractXmlSlideText(sampleSlideXml), "Slide Alpha & Beta");
const pptHits = searchSlides(
  [
    { index: 0, text: "First Slide Title" },
    { index: 1, text: "Second Alpha Body and alpha tail" },
  ],
  "Alpha",
  false,
);
assert.equal(pptHits.length, 2);
assert.deepEqual(
  pptHits.map((h) => h.slideIndex),
  [1, 1],
);
assert.equal(
  searchSlides(
    [{ index: 1, text: "Second Alpha Body and alpha tail" }],
    "Alpha",
    true,
  ).length,
  1,
);
console.log("PASS unit: PPT xml text extraction and slide search");
import JSZipUnit from "jszip";
import {
  normalizeZipPath,
  parseZipArchive,
  readZipEntryBytes,
} from "@/modules/zip/core/archive";
assert.equal(normalizeZipPath("../escape/./sub\\file.txt"), "escape/sub/file.txt");
const zipBuilder = new JSZipUnit();
zipBuilder.file("docs/readme.txt", "zip-unit-hello");
zipBuilder.file("docs/doc.pdf", "%PDF-1.4\n%%EOF");
zipBuilder.file("bin/raw.bin", new Uint8Array([1, 2, 3]));
zipBuilder.file("../escape.txt", "safe-normalized");
const zipBuf = await zipBuilder.generateAsync({ type: "uint8array" });
const parsedZip = await parseZipArchive(zipBuf);
assert.equal(parsedZip.summary.totalFiles, 4);
assert.equal(parsedZip.summary.previewableFiles, 3);
const readmeEntry = parsedZip.entries.find((e) => e.path === "docs/readme.txt")!;
assert.equal(readmeEntry.supported, true);
assert.equal(readmeEntry.printable, true);
const rawEntry = parsedZip.entries.find((e) => e.path === "bin/raw.bin")!;
assert.equal(rawEntry.supported, false);
assert.equal(rawEntry.printable, false);
const readmeBytes = await readZipEntryBytes(parsedZip.zip, readmeEntry.rawPath);
assert.equal(new TextDecoder().decode(readmeBytes), "zip-unit-hello");
console.log("PASS unit: ZIP path normalization, tree parsing, and in-memory extraction");
import {
  expandOfdDelta,
  ofdPathToSvg,
  parseOfdDocument,
  searchOfdPages,
} from "@/modules/ofd/core/parser";
import { renderOfdPageSvg } from "@/modules/ofd/core/svg";
assert.deepEqual(expandOfdDelta("g 2 4.5 3"), [4.5, 4.5, 3]);
assert.equal(ofdPathToSvg("S 10 20 L 30 20 B 40 20 50 30 50 40 C"), "M 10 20 L 30 20 C 40 20 50 30 50 40 Z");
const tinyPngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const tinyPngBytes = Uint8Array.from(atob(tinyPngBase64), (ch) => ch.charCodeAt(0));
const ofdUnitZip = new JSZipUnit();
ofdUnitZip.file(
  "OFD.xml",
  '<?xml version="1.0" encoding="UTF-8"?><ofd:OFD xmlns:ofd="http://www.ofdspec.org/2016" Version="1.1"><ofd:DocBody><ofd:DocInfo><ofd:Title>数电发票样例</ofd:Title></ofd:DocInfo><ofd:DocRoot>Doc_0/Document.xml</ofd:DocRoot></ofd:DocBody></ofd:OFD>',
);
ofdUnitZip.file(
  "Doc_0/Document.xml",
  '<?xml version="1.0" encoding="UTF-8"?><ofd:Document xmlns:ofd="http://www.ofdspec.org/2016"><ofd:CommonData><ofd:PageArea><ofd:PhysicalBox>0 0 210 140</ofd:PhysicalBox></ofd:PageArea><ofd:PublicRes>PublicRes.xml</ofd:PublicRes><ofd:TemplatePage ID="90" BaseLoc="Tpls/Tpl_0/Content.xml"/></ofd:CommonData><ofd:Pages><ofd:Page ID="1" BaseLoc="Pages/Page_0/Content.xml"/><ofd:Page ID="2" BaseLoc="Pages/Page_1/Content.xml"/></ofd:Pages></ofd:Document>',
);
ofdUnitZip.file(
  "Doc_0/PublicRes.xml",
  '<?xml version="1.0" encoding="UTF-8"?><ofd:Res xmlns:ofd="http://www.ofdspec.org/2016" BaseLoc="Res"><ofd:Fonts><ofd:Font ID="1" FontName="SimSun"/></ofd:Fonts><ofd:MultiMedias><ofd:MultiMedia ID="10" Type="Image" Format="PNG"><ofd:MediaFile>logo.png</ofd:MediaFile></ofd:MultiMedia></ofd:MultiMedias></ofd:Res>',
);
ofdUnitZip.file("Doc_0/Res/logo.png", tinyPngBytes);
ofdUnitZip.file(
  "Doc_0/Tpls/Tpl_0/Content.xml",
  '<?xml version="1.0" encoding="UTF-8"?><ofd:Page xmlns:ofd="http://www.ofdspec.org/2016"><ofd:Content><ofd:Layer ID="1"><ofd:PathObject ID="2" Boundary="5 5 200 130" LineWidth="0.4" Stroke="true"><ofd:StrokeColor Value="150 30 30"/><ofd:AbbreviatedData>S 0 0 L 200 0 L 200 130 L 0 130 C</ofd:AbbreviatedData></ofd:PathObject></ofd:Layer></ofd:Content></ofd:Page>',
);
ofdUnitZip.file(
  "Doc_0/Pages/Page_0/Content.xml",
  '<?xml version="1.0" encoding="UTF-8"?><ofd:Page xmlns:ofd="http://www.ofdspec.org/2016"><ofd:Template TemplateID="90" ZOrder="Background"/><ofd:Content><ofd:Layer ID="3"><ofd:TextObject ID="4" Boundary="20 20 80 12" Font="1" Size="5"><ofd:FillColor Value="0 0 0"/><ofd:TextCode X="0" Y="6" DeltaX="g 2 4.5">发票联</ofd:TextCode></ofd:TextObject><ofd:ImageObject ID="5" Boundary="150 15 20 20" ResourceID="10"/></ofd:Layer></ofd:Content></ofd:Page>',
);
ofdUnitZip.file(
  "Doc_0/Pages/Page_1/Content.xml",
  '<?xml version="1.0" encoding="UTF-8"?><ofd:Page xmlns:ofd="http://www.ofdspec.org/2016"><ofd:Content><ofd:Layer ID="6"><ofd:TextObject ID="7" Boundary="20 20 120 12" Font="1" Size="5"><ofd:FillColor Value="10 20 30"/><ofd:TextCode X="0" Y="6">明细金额：998.00</ofd:TextCode></ofd:TextObject></ofd:Layer></ofd:Content></ofd:Page>',
);
const ofdDocParsed = await parseOfdDocument(await ofdUnitZip.generateAsync({ type: "uint8array" }));
assert.equal(ofdDocParsed.pages.length, 2);
assert.equal(ofdDocParsed.pages[0]?.box.w, 210);
assert.equal(ofdDocParsed.pages[0]?.box.h, 140);
const svg0 = renderOfdPageSvg(ofdDocParsed, 0);
assert.ok(svg0.includes('viewBox="0 0 210 140"'));
assert.ok(svg0.includes("发票联"));
assert.ok(svg0.includes("<image "));
const ofdHits = searchOfdPages(ofdDocParsed, "998.00");
assert.equal(ofdHits.length, 1);
assert.equal(ofdHits[0]?.pageIndex, 1);
console.log("PASS unit: OFD XML/template parsing, SVG export, and page search");

import { decodeTiffPage, parseTiffDocument } from "@/modules/tiff/core/decoder";
function buildTestTiff(
  ifds: Array<{
    width: number;
    height: number;
    bps: number[];
    samples: number;
    compression: number;
    photometric: number;
    stripData: Uint8Array;
  }>,
): Uint8Array {
  // Build little-endian multi-page TIFF
  const chunks: Uint8Array[] = [];
  let cursor = 8;
  const header = new Uint8Array(8);
  const hView = new DataView(header.buffer);
  header[0] = 0x49;
  header[1] = 0x49;
  hView.setUint16(2, 42, true);
  hView.setUint32(4, 8, true);
  chunks.push(header);

  for (let idx = 0; idx < ifds.length; idx++) {
    const spec = ifds[idx]!;
    const entryCount = 10;
    const ifdSize = 2 + entryCount * 12 + 4;
    const bpsBytes = spec.bps.length > 2 ? spec.bps.length * 2 : 0;
    const stripOffset = cursor + ifdSize + bpsBytes;
    const nextIfdOffset =
      idx + 1 < ifds.length ? stripOffset + spec.stripData.byteLength : 0;

    const ifdBuf = new Uint8Array(ifdSize + bpsBytes);
    const view = new DataView(ifdBuf.buffer);
    view.setUint16(0, entryCount, true);
    const putEntry = (
      slot: number,
      tag: number,
      type: number,
      count: number,
      val: number,
    ) => {
      const off = 2 + slot * 12;
      view.setUint16(off, tag, true);
      view.setUint16(off + 2, type, true);
      view.setUint32(off + 4, count, true);
      view.setUint32(off + 8, val, true);
    };
    putEntry(0, 256, 4, 1, spec.width);
    putEntry(1, 257, 4, 1, spec.height);
    if (spec.bps.length <= 2) {
      const packed =
        spec.bps.length === 1
          ? spec.bps[0]!
          : spec.bps[0]! | (spec.bps[1]! << 16);
      putEntry(2, 258, 3, spec.bps.length, packed);
    } else {
      const bpsOff = cursor + ifdSize;
      for (let b = 0; b < spec.bps.length; b++) {
        view.setUint16(ifdSize + b * 2, spec.bps[b]!, true);
      }
      putEntry(2, 258, 3, spec.bps.length, bpsOff);
    }
    putEntry(3, 259, 3, 1, spec.compression);
    putEntry(4, 262, 3, 1, spec.photometric);
    putEntry(5, 273, 4, 1, stripOffset);
    putEntry(6, 277, 3, 1, spec.samples);
    putEntry(7, 278, 4, 1, spec.height);
    putEntry(8, 279, 4, 1, spec.stripData.byteLength);
    putEntry(9, 284, 3, 1, 1);
    view.setUint32(2 + entryCount * 12, nextIfdOffset, true);

    chunks.push(ifdBuf, spec.stripData);
    cursor += ifdBuf.byteLength + spec.stripData.byteLength;
  }

  const out = new Uint8Array(cursor);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

// Pack 9-bit MSB-first TIFF LZW codes: [CLEAR(256), r, g, b, r2, g2, b2, EOI(257)]
function packLzw9Bit(codes: number[]): Uint8Array {
  let bitBuf = 0;
  let bitCount = 0;
  const bytes: number[] = [];
  for (const code of codes) {
    bitBuf = (bitBuf << 9) | (code & 0x1ff);
    bitCount += 9;
    while (bitCount >= 8) {
      bitCount -= 8;
      bytes.push((bitBuf >>> bitCount) & 0xff);
    }
  }
  if (bitCount > 0) {
    bytes.push((bitBuf << (8 - bitCount)) & 0xff);
  }
  return Uint8Array.from(bytes);
}

const tiffMulti = buildTestTiff([
  {
    width: 2,
    height: 1,
    bps: [8, 8, 8],
    samples: 3,
    compression: 1,
    photometric: 2,
    stripData: Uint8Array.from([200, 100, 50, 10, 20, 30]),
  },
  {
    width: 2,
    height: 2,
    bps: [8],
    samples: 1,
    compression: 32773,
    photometric: 1,
    // PackBits: -1 (repeat 120 twice), 1 (literal 10, 20)
    stripData: Uint8Array.from([255, 120, 1, 10, 20]),
  },
  {
    width: 2,
    height: 1,
    bps: [8, 8, 8],
    samples: 3,
    compression: 5,
    photometric: 2,
    stripData: packLzw9Bit([256, 11, 22, 33, 44, 55, 66, 257]),
  },
]);
const parsedTiff = parseTiffDocument(tiffMulti);
assert.equal(parsedTiff.pages.length, 3);
const tp0 = await decodeTiffPage(parsedTiff, 0);
assert.deepEqual(Array.from(tp0.rgba), [200, 100, 50, 255, 10, 20, 30, 255]);
const tp1 = await decodeTiffPage(parsedTiff, 1);
assert.deepEqual(Array.from(tp1.rgba.slice(0, 8)), [120, 120, 120, 255, 120, 120, 120, 255]);
assert.deepEqual(Array.from(tp1.rgba.slice(8, 16)), [10, 10, 10, 255, 20, 20, 20, 255]);
const tp2 = await decodeTiffPage(parsedTiff, 2);
assert.deepEqual(Array.from(tp2.rgba), [11, 22, 33, 255, 44, 55, 66, 255]);
console.log("PASS unit: multi-page TIFF IFD, uncompressed, PackBits, and LZW decoding");
