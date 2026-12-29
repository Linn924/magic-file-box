import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { app, BrowserWindow, type WebContents } from "electron";
import type { Suite } from "../../../../tests/context";
import { printTestDriver } from "../../../../tests/printTestDriver";

function createTwoPageTiffBytes(): Uint8Array {
  // Two-page uncompressed RGB TIFF (40x30 page 1 red, 40x30 page 2 blue)
  const w = 40;
  const h = 30;
  const makeRgbStrip = (r: number, g: number, b: number) => {
    const buf = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      buf[i * 3] = r;
      buf[i * 3 + 1] = g;
      buf[i * 3 + 2] = b;
    }
    return buf;
  };
  const pages = [makeRgbStrip(220, 40, 40), makeRgbStrip(30, 90, 210)];
  const chunks: Uint8Array[] = [];
  let cursor = 8;
  const hdr = new Uint8Array(8);
  const hv = new DataView(hdr.buffer);
  hdr[0] = 0x49;
  hdr[1] = 0x49;
  hv.setUint16(2, 42, true);
  hv.setUint32(4, 8, true);
  chunks.push(hdr);

  for (let idx = 0; idx < pages.length; idx++) {
    const strip = pages[idx]!;
    const entryCount = 10;
    const ifdSize = 2 + entryCount * 12 + 4;
    const bpsOff = cursor + ifdSize;
    const stripOff = bpsOff + 6;
    const nextIfd = idx + 1 < pages.length ? stripOff + strip.byteLength : 0;

    const buf = new Uint8Array(ifdSize + 6);
    const v = new DataView(buf.buffer);
    v.setUint16(0, entryCount, true);
    const put = (slot: number, tag: number, type: number, count: number, val: number) => {
      const off = 2 + slot * 12;
      v.setUint16(off, tag, true);
      v.setUint16(off + 2, type, true);
      v.setUint32(off + 4, count, true);
      v.setUint32(off + 8, val, true);
    };
    put(0, 256, 4, 1, w);
    put(1, 257, 4, 1, h);
    put(2, 258, 3, 3, bpsOff);
    put(3, 259, 3, 1, 1);
    put(4, 262, 3, 1, 2);
    put(5, 273, 4, 1, stripOff);
    put(6, 277, 3, 1, 3);
    put(7, 278, 4, 1, h);
    put(8, 279, 4, 1, strip.byteLength);
    put(9, 284, 3, 1, 1);
    v.setUint32(2 + entryCount * 12, nextIfd, true);
    v.setUint16(ifdSize, 8, true);
    v.setUint16(ifdSize + 2, 8, true);
    v.setUint16(ifdSize + 4, 8, true);

    chunks.push(buf, strip);
    cursor += buf.byteLength + strip.byteLength;
  }

  const out = new Uint8Array(cursor);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

const suite: Suite = async (c) => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "mfb-tiff-e2e-"));
  try {
    const tiffPath = path.join(tempDir, "scans-multipage.tiff");
    writeFileSync(tiffPath, createTwoPageTiffBytes());

    const win = await c.program.openPath(tiffPath);
    try {
      await c.check(
        win,
        "multi-page TIFF decodes page 1 onto canvas with 2 total pages",
        "document.querySelector('.preview-body')?.dataset.loadPhase === 'ready' && document.querySelectorAll('.tiff-page').length === 2 && document.querySelector('.page-nav input')?.max === '2' && (() => { const c0 = document.querySelectorAll('.tiff-page')[0]?.querySelector('canvas'); if (!c0) return false; const d = c0.getContext('2d').getImageData(0, 0, 1, 1).data; return d[0] > 180 && d[2] < 80; })()",
      );

      await c.evaluate(
        win,
        "(()=>{const p=document.querySelector('.page-nav input');p.value='2';p.dispatchEvent(new Event('change',{bubbles:true}));})()",
      );
      await c.check(
        win,
        "jumping to TIFF page 2 lazily decodes blue scan page",
        "document.querySelector('.page-nav input')?.value === '2' && (() => { const c1 = document.querySelectorAll('.tiff-page')[1]?.querySelector('canvas'); if (!c1) return false; const d = c1.getContext('2d').getImageData(0, 0, 1, 1).data; return d[2] > 180 && d[0] < 80; })()",
      );

      await c.click(win, ".tiff-rotate");
      await c.check(
        win,
        "TIFF rotate button rotates view by 90 degrees",
        "document.querySelector('.tiff-rotate')?.getAttribute('aria-label')?.includes('90°')",
      );

      printTestDriver.reset();
      const intercept = (_event: Electron.Event, wc: WebContents) => {
        wc.getPrintersAsync = async () => [
          {
            name: "tiff-test-printer",
            displayName: "TIFF 模拟打印出口",
            isDefault: true,
            status: 0,
            description: "test",
            options: {},
          },
        ];
      };
      app.on("web-contents-created", intercept);
      try {
        await c.click(win, ".file-print-button");
        const getPanel = () =>
          BrowserWindow.getAllWindows().find((w) =>
            w.webContents.getURL().includes("print-panel=1"),
          );
        for (let i = 0; i < 80 && !getPanel(); i++) await c.pause(50);
        const panel = getPanel();
        assert.ok(panel, "TIFF file must open print panel");
        await c.check(
          panel,
          "print panel shows multi-page TIFF preview with pager",
          "document.querySelector('.preview-file-name')?.textContent === 'scans-multipage.tiff' && document.querySelector('.paper-pager-text')?.textContent.includes('1 / 2 张') && !!document.querySelector('.paper-sheet canvas') && document.querySelector('.print-go')?.disabled === false",
        );
        await c.click(panel, ".print-go");
        await c.check(
          panel,
          "multi-page TIFF submits 2-page print job",
          "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
        );
        assert.equal(printTestDriver.nativePrints.length, 1);
        assert.equal(printTestDriver.nativePrints[0]?.pdfPageCount, 2);
        panel.close();
        await c.pause(150);
      } finally {
        app.removeListener("web-contents-created", intercept);
      }
    } finally {
      c.close(win);
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
};

export default suite;
