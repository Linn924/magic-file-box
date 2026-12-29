import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { app, BrowserWindow, type WebContents } from "electron";
import JSZip from "jszip";
import type { Suite } from "../../../../tests/context";
import { printTestDriver } from "../../../../tests/printTestDriver";

const suite: Suite = async (c) => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "mfb-ofd-e2e-"));
  try {
    const zip = new JSZip();
    zip.file(
      "OFD.xml",
      '<?xml version="1.0" encoding="UTF-8"?><ofd:OFD xmlns:ofd="http://www.ofdspec.org/2016" Version="1.1"><ofd:DocBody><ofd:DocInfo><ofd:Title>电子发票测试</ofd:Title></ofd:DocInfo><ofd:DocRoot>Doc_0/Document.xml</ofd:DocRoot></ofd:DocBody></ofd:OFD>',
    );
    zip.file(
      "Doc_0/Document.xml",
      '<?xml version="1.0" encoding="UTF-8"?><ofd:Document xmlns:ofd="http://www.ofdspec.org/2016"><ofd:CommonData><ofd:PageArea><ofd:PhysicalBox>0 0 210 140</ofd:PhysicalBox></ofd:PageArea><ofd:PublicRes>PublicRes.xml</ofd:PublicRes></ofd:CommonData><ofd:Pages><ofd:Page ID="1" BaseLoc="Pages/Page_0/Content.xml"/><ofd:Page ID="2" BaseLoc="Pages/Page_1/Content.xml"/></ofd:Pages></ofd:Document>',
    );
    zip.file(
      "Doc_0/PublicRes.xml",
      '<?xml version="1.0" encoding="UTF-8"?><ofd:Res xmlns:ofd="http://www.ofdspec.org/2016"><ofd:Fonts><ofd:Font ID="1" FontName="SimSun"/></ofd:Fonts></ofd:Res>',
    );
    zip.file(
      "Doc_0/Pages/Page_0/Content.xml",
      '<?xml version="1.0" encoding="UTF-8"?><ofd:Page xmlns:ofd="http://www.ofdspec.org/2016"><ofd:Content><ofd:Layer ID="1"><ofd:PathObject ID="2" Boundary="10 10 190 120" LineWidth="0.5" Stroke="true"><ofd:StrokeColor Value="180 30 30"/><ofd:AbbreviatedData>S 0 0 L 190 0 L 190 120 L 0 120 C</ofd:AbbreviatedData></ofd:PathObject><ofd:TextObject ID="3" Boundary="20 20 120 14" Font="1" Size="6"><ofd:FillColor Value="0 0 0"/><ofd:TextCode X="0" Y="8">OFD-PAGE-1-INVOICE</ofd:TextCode></ofd:TextObject></ofd:Layer></ofd:Content></ofd:Page>',
    );
    zip.file(
      "Doc_0/Pages/Page_1/Content.xml",
      '<?xml version="1.0" encoding="UTF-8"?><ofd:Page xmlns:ofd="http://www.ofdspec.org/2016"><ofd:Content><ofd:Layer ID="4"><ofd:TextObject ID="5" Boundary="20 20 120 14" Font="1" Size="6"><ofd:FillColor Value="0 0 0"/><ofd:TextCode X="0" Y="8">OFD-PAGE-2-TARGET</ofd:TextCode></ofd:TextObject></ofd:Layer></ofd:Content></ofd:Page>',
    );

    const ofdPath = path.join(tempDir, "invoice-sample.ofd");
    writeFileSync(ofdPath, await zip.generateAsync({ type: "nodebuffer" }));

    const win = await c.program.openPath(ofdPath);
    try {
      await c.check(
        win,
        "OFD vector pages preserve viewBox, paths, transforms and render text below top margin",
        "(() => { const phase = document.querySelector('.preview-body')?.dataset.loadPhase; const pages = document.querySelectorAll('.ofd-page'); const svg = pages[0]?.querySelector('svg'); const path = svg?.querySelector('path'); const txt = svg?.querySelector('text'); if (phase !== 'ready' || pages.length !== 2 || !svg || !path || !txt) return false; return svg.getAttribute('viewBox') === '0 0 210 140' && !!path.getAttribute('d')?.includes('L 190 0') && (path.getAttribute('stroke') || '').includes('rgb(180') && !!svg.querySelector('g[transform]') && txt.textContent?.includes('OFD-PAGE-1-INVOICE') && txt.getBoundingClientRect().top > svg.getBoundingClientRect().top + 5 && document.querySelector('.page-nav input')?.max === '2'; })()",
      );
      await c.check(
        win,
        "OFD toolbar merges rotate into fit group, groups search left, and places print right",
        "(() => { const bar = document.querySelector('.actbar'); const v = bar?.querySelector('[data-preview-group=view]'); const f = bar?.querySelector('[data-preview-group=fit]'); const q = bar?.querySelector('[data-ofd-group=query]'); const sp = bar?.querySelector('.flex-sp'); const o = bar?.querySelector('[data-preview-group=output]'); if (!v || !f || !q || !sp || !o) return false; const lw = (el) => parseFloat(getComputedStyle(el).borderLeftWidth); const rw = (el) => parseFloat(getComputedStyle(el).borderRightWidth); return lw(v) === 0 && rw(v) === 0 && lw(f) > 0.5 && lw(f) <= 1.5 && rw(f) === 0 && !!f.querySelector('.ofd-rotate') && lw(q) > 0.5 && lw(q) <= 1.5 && rw(q) === 0 && !!q.querySelector('.ofd-search-toggle') && (sp.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && lw(o) === 0 && rw(o) === 0 && !!bar.lastElementChild?.querySelector('.immersive-toggle'); })()",
      );

      await c.click(win, ".ofd-search-toggle");
      await c.evaluate(
        win,
        "(()=>{const i=document.querySelector('.ofd-search-input');i.value='OFD-PAGE-2-TARGET';i.dispatchEvent(new Event('input',{bubbles:true}));})()",
      );
      await c.check(
        win,
        "OFD search finds text on page 2 and navigates",
        "document.querySelector('.ofd-search-count')?.textContent.includes('1 / 1') && document.querySelector('.page-nav input')?.value === '2' && document.querySelectorAll('.ofd-page')[1]?.querySelector('svg text')?.textContent.includes('OFD-PAGE-2-TARGET')",
      );

      printTestDriver.reset();
      const intercept = (_event: Electron.Event, wc: WebContents) => {
        wc.getPrintersAsync = async () => [
          {
            name: "ofd-test-printer",
            displayName: "OFD 模拟打印出口",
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
        assert.ok(panel, "OFD file must open print panel");
        await c.check(
          panel,
          "print panel shows real multi-page OFD SVG preview",
          "document.querySelector('.preview-file-name')?.textContent === 'invoice-sample.ofd' && document.querySelector('.paper-pager-text')?.textContent.includes('1 / 2 张') && !!document.querySelector('.paper-sheet svg') && document.querySelector('.print-go')?.disabled === false",
        );
        await c.click(panel, ".print-go");
        await c.check(
          panel,
          "OFD submits vector print job",
          "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
        );
        assert.equal(printTestDriver.nativePrints.length, 1);
        assert.equal(printTestDriver.nativePrints[0]?.pdfPageCount, 2);
        assert.equal(printTestDriver.nativePrints[0]?.hasVectorFont, true);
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
