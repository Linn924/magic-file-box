import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { app, BrowserWindow, type WebContents } from "electron";
import JSZip from "jszip";
import type { Suite } from "../../../../tests/context";
import { printTestDriver } from "../../../../tests/printTestDriver";

const suite: Suite = async (c) => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "mfb-zip-e2e-"));
  try {
    const zip = new JSZip();
    zip.file("docs/hello.txt", "zip-inner-text-ok");
    zip.file("docs/sample.pdf", readFileSync(c.fixture("document.pdf")));
    zip.file("misc/raw.bin", new Uint8Array([0, 1, 2, 3, 4]));
    const zipPath = path.join(tempDir, "bundle.zip");
    writeFileSync(zipPath, await zip.generateAsync({ type: "nodebuffer" }));

    const win = await c.program.openPath(zipPath);
    try {
      await c.check(
        win,
        "ZIP archive renders tree rows and unsupported badge",
        "document.querySelector('.preview-body')?.dataset.loadPhase === 'ready' && document.querySelectorAll('.zip-row').length >= 4 && document.querySelector('.zip-unsupported')?.textContent.includes('暂不支持')",
      );

      await c.evaluate(
        win,
        "(()=>{const i=document.querySelector('.zip-search-input');i.value='hello';i.dispatchEvent(new Event('input',{bubbles:true}));})()",
      );
      await c.check(
        win,
        "ZIP search filters entries in memory",
        "document.querySelectorAll('.zip-row.is-file').length === 1 && document.querySelector('.zip-entry-name')?.textContent === 'hello.txt'",
      );

      await c.click(win, ".zip-open-btn");
      await c.check(
        win,
        "clicking open preview opens inner text file as a new tab without disk extraction",
        "document.querySelectorAll('.tab').length === 2 && document.querySelector('.preview-tab:not([style*=none]) .filename strong')?.textContent === 'hello.txt' && document.querySelector('.preview-tab:not([style*=none]) .preview-body')?.textContent.includes('zip-inner-text-ok')",
      );

      await c.click(win, ".tab.active .tab-close");
      await c.check(
        win,
        "closing inner tab returns cleanly to ZIP tab",
        "document.querySelectorAll('.tab').length === 1 && document.querySelector('.filename strong')?.textContent === 'bundle.zip'",
      );

      await c.evaluate(
        win,
        "(()=>{const i=document.querySelector('.zip-search-input');i.value='sample.pdf';i.dispatchEvent(new Event('input',{bubbles:true}));})()",
      );
      await c.check(
        win,
        "ZIP search finds inner printable PDF",
        "document.querySelectorAll('.zip-row.is-file').length === 1 && !!document.querySelector('.zip-print-btn')",
      );

      printTestDriver.reset();
      const intercept = (_event: Electron.Event, wc: WebContents) => {
        wc.getPrintersAsync = async () => [
          {
            name: "zip-test-printer",
            displayName: "ZIP 模拟打印出口",
            isDefault: true,
            status: 0,
            description: "test",
            options: {},
          },
        ];
      };
      app.on("web-contents-created", intercept);
      try {
        await c.click(win, ".zip-print-btn");
        const getPanel = () =>
          BrowserWindow.getAllWindows().find((w) =>
            w.webContents.getURL().includes("print-panel=1"),
          );
        for (let i = 0; i < 80 && !getPanel(); i++) await c.pause(50);
        const panel = getPanel();
        assert.ok(panel, "ZIP inner PDF must open print settings window");
        await c.check(
          panel,
          "print panel receives inner PDF in memory",
          "document.querySelector('.preview-file-name')?.textContent === 'sample.pdf' && document.querySelector('.paper-caption')?.textContent.includes('2 页') && document.querySelector('.print-go')?.disabled === false",
        );
        await c.click(panel, ".print-go");
        await c.check(
          panel,
          "inner PDF prints through native vector spooler",
          "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
        );
        assert.equal(printTestDriver.nativePrints.length, 1);
        assert.equal(printTestDriver.nativePrints[0]?.payload.documentName, "sample.pdf");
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
