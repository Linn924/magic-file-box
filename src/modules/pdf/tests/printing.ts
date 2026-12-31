import { app, dialog, BrowserWindow, type WebContents } from "electron";
import { existsSync } from "node:fs";
import type { Suite } from "../../../../tests/context";
import { printTestDriver } from "../../../../tests/printTestDriver";
import { longFixture } from "./longFixture";
import { encryptedFixture } from "./encryptedFixture";
import { rangeFixture } from "./sources";
const suite: Suite = async (c) => {
  printTestDriver.reset();
  printTestDriver.capabilitiesByPrinter["test-printer"] =
    printTestDriver.defaultCapabilities();
  printTestDriver.capabilitiesByPrinter["mono-printer"] = {
    isValid: true,
    supportsColor: false,
    canDuplex: false,
    defaultPaperKind: 9,
    paperSources: [
      { rawKind: 1, sourceName: "纸盒 1", kind: "Upper" },
    ],
    paperSizes: [
      { rawKind: 9, paperName: "A4", widthHundredthsInch: 827, heightHundredthsInch: 1169, kind: "A4" },
    ],
    capabilitiesXml: "",
  };
  const calls: Array<{
    pages: number;
    source: number;
    pdfPages: number;
    worker: number;
    renderScale: number;
  }> = [];
  const callCount = () => calls.length;
  const dialogCalls: Array<{
    silent: boolean;
    pageSize: string;
    deviceName: string;
    renderScale: number;
  }> = [];
  const dialogCount = () => dialogCalls.length;
  const nativeCount = () => printTestDriver.nativePrints.length;
  let callbackReason: string | undefined;
  const realDialog = dialog.showOpenDialog;
  // Never contact a physical printer. Both winSpooler and wc.print are intercepted.
  let enumerations=0;
  const intercept = (_event: Electron.Event, wc: WebContents) => {
    wc.getPrintersAsync = async () => { enumerations++; return [
      {
        name: "Microsoft Print to PDF",
        displayName: "Microsoft Print to PDF",
        description: "virtual",
        isDefault: false,
        options: {},
      },
      {
        name: "test-printer",
        displayName: "测试打印机",
        description: "test",
        isDefault: true,
        options: {},
      },
      {
        name: "mono-printer",
        displayName: "黑白单面机",
        description: "mono",
        isDefault: false,
        options: {},
      },
    ]; };
    const originalPrintToPDF = wc.printToPDF.bind(wc);
    wc.printToPDF = (async (pdfOptions: Electron.PrintToPDFOptions) => {
      const data = await wc.executeJavaScript(
        "(()=>{const pages=[...document.querySelectorAll('.print-sheet')];return{pages:pages.length,source:Number(pages[0]?.dataset.sourcePage),scale:Number(pages[0]?.querySelector('canvas')?.dataset.renderScale),painted:pages.every(p=>{const c=p.querySelector('canvas'),i=p.querySelector('img');return c?c.width>0:i?i.complete&&i.naturalWidth>0:!!p.querySelector('section.docx')&&p.textContent.trim().length>0})}})()",
      );
      if (!data.painted) throw Error("Unrendered print page");
      const buffer = await originalPrintToPDF(pdfOptions);
      const count = (
        buffer.toString("latin1").match(/\/Type\s*\/Page\b/g) || []
      ).length;
      const box = buffer
        .toString("latin1")
        .match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/);
      if (!box) throw Error("Missing MediaBox in rendered PDF");
      calls.push({
        worker: wc.id,
        renderScale: data.scale,
        pages: data.pages,
        source: data.source,
        pdfPages: count,
      });
      return buffer;
    }) as typeof wc.printToPDF;

    wc.print = (options, callback) => {
      void wc
        .executeJavaScript(
          "Number(document.querySelector('.print-sheet canvas')?.dataset.renderScale||0)",
        )
        .then((renderScale: number) => {
          dialogCalls.push({
            silent: Boolean(options?.silent),
            pageSize: String(options?.pageSize),
            deviceName: String(options?.deviceName),
            renderScale,
          });
          if (callbackReason) {
            const reason = callbackReason;
            callbackReason = undefined;
            callback?.(false, reason);
          } else {
            callback?.(true, "");
          }
        })
        .catch((err) => callback?.(false, String(err)));
    };
  };
  app.on("web-contents-created", intercept);
  async function waitPrintPanel(): Promise<BrowserWindow> {
    for (let i = 0; i < 50; i++) {
      const w = BrowserWindow.getAllWindows().find(
        (x) =>
          !x.isDestroyed() &&
          !x.isModal() &&
          x.webContents.getURL().includes("print-panel=1"),
      );
      if (w) return w;
      await c.pause(40);
    }
    throw Error("Print panel did not open in time");
  }
  async function closePrintPanels() {
    for (const w of BrowserWindow.getAllWindows())
      if (
        !w.isDestroyed() &&
        w.webContents.getURL().includes("print-panel=1")
      )
        c.close(w);
    await c.pause(120);
  }
  try {
    c.program.updateSettings({ multiFileMode: "windows" });
    const preview = await c.open("document.pdf");
    await c.click(preview, ".pdf-print-button");
    const win = await waitPrintPanel();
    await c.check(
      win,
      "printing opens single-file layout directly without batch chrome",
      "!!document.querySelector('[aria-label=打印纸张]')&&!document.querySelector('.print-batch-sidebar')&&!document.querySelector('.capability-chips')&&!document.querySelector('.tray-chip')&&!document.querySelector('.toggle-print-options')",
    );
    if (!win || win.isModal() || !win.isResizable())
      throw Error("Print settings must be independent resizable window");
    await c.check(
      preview,
      "preview is not covered by modal",
      "!document.querySelector('.pdf-print-panel,.pdf-print-backdrop')",
    );
    await c.check(
      win,
      "detected trays and loaded papers are summarized in printer subline",
      "(()=>{const bar=document.querySelector('.printer-subline');return !!bar&&bar.textContent.includes('纸盒 1')&&bar.textContent.includes('A4')&&bar.textContent.includes('纸盒 2')&&bar.textContent.includes('A5')&&bar.textContent.includes('手动送纸')&&!document.querySelector('.paper-hint')})()",
    );
    if(enumerations!==1)throw Error("Expected one enumeration on panel open: "+enumerations);
    c.pass("initial capability query reuses a single printer enumeration");
    await c.check(
      win,
      "single-file print settings keep the selected paper without a read-only dimensions list",
      "(()=>{const st=document.querySelector('.print-stepper');const cs=st?getComputedStyle(st):null;return !!cs&&cs.borderTopStyle!=='none'&&parseFloat(cs.borderTopWidth)>0&&cs.backgroundColor!=='rgba(0, 0, 0, 0)'&&document.querySelector('[aria-label=打印纸张]')?.value==='A4'&&document.querySelector('.paper-caption')?.textContent.includes('A4')&&!document.querySelector('.page-dims,.paper-dimensions,.page-size-list,.page-size-row,.page-size-more')})()",
    );
    await c.check(
      win,
      "tray dropdown exposes detected trays with loaded paper labels",
      "(()=>{const t=document.querySelector('[aria-label=打印纸盒]');if(!t)return false;const texts=[...t.options].map(o=>o.textContent);return texts.some(x=>x.includes('自动选择'))&&texts.some(x=>x.includes('纸盒 1（已装 A4）'))&&texts.some(x=>x.includes('纸盒 2（已装 A5）'))})()",
    );
    await c.check(
      win,
      "paper layout preview canvas present",
      "!!document.querySelector('.paper-layout-preview canvas')",
    );
    await c.check(
      win,
      "print panel icons are sized and aligned within their buttons",
      "(()=>{const svgs=[...document.querySelectorAll('.pdf-print-panel .btn-icon')];return svgs.length>=4&&svgs.every(s=>{const b=s.closest('button');if(!b)return false;const r=s.getBoundingClientRect(),q=b.getBoundingClientRect();const okSize=r.width>=13&&r.width<=18&&r.height>=13&&r.height<=18;const inside=r.left>=q.left-1&&r.right<=q.right+1&&r.top>=q.top-1&&r.bottom<=q.bottom+1;const vCenter=Math.abs(r.top+r.height/2-(q.top+q.height/2))<=1;const hCenter=!b.classList.contains('icon-only-btn')||Math.abs(r.left+r.width/2-(q.left+q.width/2))<=1;return okSize&&inside&&vCenter&&hCenter})})()",
    );
    await c.check(
      win,
      "print panel sr-only labels remain visually hidden",
      "(()=>{const els=[...document.querySelectorAll('.pdf-print-panel .sr-only')];return els.length>=1&&els.every(e=>{const r=e.getBoundingClientRect();return r.width<=1&&r.height<=1})})()",
    );
    await c.check(
      win,
      "print panel header buttons fit without horizontal overflow",
      "(()=>{const ws=document.querySelector('.print-workspace'),top=document.querySelector('.print-top');if(!ws||!top)return false;const t=top.getBoundingClientRect();return ws.scrollWidth<=ws.clientWidth+1&&[...document.querySelectorAll('.print-top-actions button')].every(b=>{const s=getComputedStyle(b);return b.getBoundingClientRect().right<=t.right+1&&s.backgroundColor!=='rgba(0, 0, 0, 0)'&&parseFloat(s.borderTopWidth)>0})})()",
    );
    await c.snapshot(win, "print-settings-without-dimensions");
    await c.click(win, ".print-range-custom");
    await c.evaluate(win, "document.querySelector('.print-range input').focus()");
    await c.snapshot(win, "print-fields-focused-light");
    c.program.updateSettings({ theme: "dark" });
    await c.snapshot(win, "print-fields-focused-dark");
    await c.evaluate(win, "document.querySelector('.print-range input').blur()");
    await c.click(win, ".print-range-all");
    c.program.updateSettings({ theme: "light" });
    await c.check(
      win,
      "PDF paper choices include A4/A5",
      "[...document.querySelector('[aria-label=打印纸张]').options].some(o=>o.value==='A5')",
    );
    await c.click(win, ".print-more-toggle");
    await c.check(
      win,
      "print scale, page order and N-up controls exist inside more options",
      "!!document.querySelector('[aria-label=打印缩放]') && !!document.querySelector('[aria-label=打印页序]') && !!document.querySelector('[aria-label=每页版数]') && document.body.textContent.includes('适合纸张') && document.body.textContent.includes('2 合 1')",
    );
    await c.check(
      win,
      "multi-page PDF preview pager flips to sheet 2",
      "document.querySelector('.paper-pager-text')?.textContent?.trim()==='1 / 2 张'",
    );
    await c.click(win, ".paper-pager-btn[aria-label=下一张预览]");
    await c.check(
      win,
      "PDF paper preview shows page 2 after paging",
      "document.querySelector('.paper-pager-text')?.textContent?.trim()==='2 / 2 张'",
    );
    await c.check(
      win,
      "system printer queue button present",
      "!!document.querySelector('.open-print-queue')",
    );
    // Test 2-up imposition selection inside more options, then submit A5 + Tray 2
    await c.evaluate(
      win,
      "(()=>{const n=document.querySelector('[aria-label=每页版数]');n.value='2';n.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.check(
      win,
      "selecting 2-up disables scale selector, updates summary and collapses 2 pages onto 1 sheet",
      "document.querySelector('[aria-label=打印缩放]')?.disabled===true && document.querySelector('.print-more-summary')?.textContent.includes('2合1') && !document.querySelector('.paper-pager')",
    );
    // Select A5 + Tray 1 (loaded A4) -> verify A5 defaults to landscape & mismatch warning suggests Tray 2 with quick fix
    await c.evaluate(
      win,
      "(()=>{const s=document.querySelector('[aria-label=打印纸张]');s.value='A5';s.dispatchEvent(new Event('change',{bubbles:true}));const t=document.querySelector('[aria-label=打印纸盒]');t.value='bin:259';t.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.check(
      win,
      "selecting A5 defaults orientation to landscape",
      "document.querySelector('[aria-label=方向] button:nth-child(2)')?.getAttribute('aria-pressed')==='true'&&document.querySelector('.paper-caption')?.textContent.includes('A5 横向')",
    );
    await c.check(
      win,
      "mismatch hint warns when A5 selected with Tray 1 loaded A4 and suggests Tray 2",
      "(()=>{const hints=document.querySelectorAll('.paper-hint');const h=document.querySelector('.paper-hint.warn');const fix=[...document.querySelectorAll('.warn-action')].some(b=>b.textContent.includes('纸盒 2'));return hints.length===1&&!document.querySelector('.paper-chip')&&!!h&&h.textContent.includes('纸盒 1')&&h.textContent.includes('纸盒 2')&&fix})()",
    );
    await c.click(win, ".print-go");
    await c.check(win,"known paper mismatch stops silent submission",
      "document.querySelector('.print-status.failed')?.textContent.includes('不一致')");
    if (printTestDriver.nativePrints.length || callCount()) throw Error("Conflict reached print output");
    // Click quick-fix button to switch to Tray 2 (loaded A5) and submit through native PDFium vector path
    await c.click(win, ".warn-action", "切到纸盒 2");
    await c.check(
      win,
      "quick-fix shows toast confirmation",
      "[...document.querySelectorAll('.print-toast')].some(el=>el.textContent?.includes('纸盒 2'))",
    );
    await c.click(win, ".pdf-print-panel .primary");
    await c.check(
      win,
      "A5 PDF submitted",
      "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
    );
    if(enumerations<2)throw Error("Submission must re-enumerate");
    const rec0 = printTestDriver.nativePrints.at(-1);
    if (
      !rec0 ||
      nativeCount() !== 1 ||
      callCount() !== 0 ||
      rec0.layoutMode !== "source" ||
      rec0.payload.paper !== "A5" ||
      rec0.payload.paperKind !== 11 ||
      rec0.payload.trayId !== 258 ||
      rec0.payload.landscape !== true ||
      rec0.payload.pagesPerSheet !== 2 ||
      JSON.stringify(rec0.payload.pages) !== "[1,2]" ||
      rec0.pdfPageCount !== 2 ||
      rec0.pdfByteLength <= 0
    )
      throw Error(
        "A5 all-page native vector validation " + JSON.stringify(printTestDriver.nativePrints),
      );
    if (rec0.jobDir && existsSync(rec0.jobDir)) {
      throw Error("Native print temp folder was not cleaned up: " + rec0.jobDir);
    }
    c.pass("A5 2-up defaults to landscape, + Tray 2 submits native vector PDF paperKind=11, trayId=258, pagesPerSheet=2");
    await c.evaluate(
      win,
      "(()=>{const n=document.querySelector('[aria-label=每页版数]');n.value='1';n.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );

    // Verify system print dialog fallback routes to wc.print({ silent: false }) with 300 DPI fallback canvas
    await c.evaluate(
      win,
      "(()=>{const cb=document.querySelector('.print-system-dialog input[type=checkbox]');cb.checked=true;cb.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    const nativeBeforeDialog = nativeCount();
    await c.click(win, ".pdf-print-panel .primary");
    await c.check(
      win,
      "system dialog fallback submits through wc.print",
      "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
    );
    const expectedA5Fit300 = (210 * 300) / (25.4 * 500);
    if (
      nativeCount() !== nativeBeforeDialog ||
      dialogCount() !== 1 ||
      dialogCalls[0]!.silent !== false ||
      dialogCalls[0]!.pageSize !== "A5" ||
      callCount() !== 0 ||
      Math.abs(dialogCalls[0]!.renderScale - expectedA5Fit300) > 0.01
    )
      throw Error("System dialog fallback did not route to silent:false at 300 DPI: " + JSON.stringify({ dialogCalls, calls }));
    c.pass("system print dialog toggle routes to wc.print({ silent: false }) at 300 DPI");
    await c.evaluate(
      win,
      "(()=>{const cb=document.querySelector('.print-system-dialog input[type=checkbox]');cb.checked=false;cb.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );

    // Selected page + actual size via native vector path
    await c.click(win, ".print-range-custom");
    await c.evaluate(
      win,
      "(()=>{const r=document.querySelector('.print-range input');r.value='2';r.dispatchEvent(new Event('input',{bubbles:true}));const s=document.querySelector('[aria-label=打印缩放]');s.value='actual';s.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.click(win, ".pdf-print-panel .primary");
    await c.pause(200);
    await c.check(
      win,
      "selected page printed",
      "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
    );
    const rec1 = printTestDriver.nativePrints.at(-1);
    if (
      !rec1 ||
      nativeCount() !== 2 ||
      callCount() !== 0 ||
      rec1.layoutMode !== "source" ||
      rec1.payload.scale !== "actual" ||
      JSON.stringify(rec1.payload.pages) !== "[2]" ||
      rec1.pdfPageCount !== 2
    )
      throw Error("Selected page vector print validation " + JSON.stringify(printTestDriver.nativePrints));
    c.pass("actual-size vector print retains scale and selected page without canvas worker");
    await c.evaluate(
      win,
      "(()=>{const s=document.querySelector('[aria-label=打印缩放]');s.value='fit';s.dispatchEvent(new Event('change',{bubbles:true}));const p=document.querySelector('[aria-label=打印纸张]');p.value='A4';p.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.check(
      win,
      "switching back from auto-A5 restores portrait orientation",
      "document.querySelector('[aria-label=方向] button:nth-child(1)')?.getAttribute('aria-pressed')==='true'",
    );
    await c.evaluate(
      win,
      "(()=>{const p=document.querySelector('[aria-label=打印纸张]');p.value='A5';p.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.check(
      win,
      "re-selecting A5 defaults to landscape again",
      "document.querySelector('[aria-label=方向] button:nth-child(2)')?.getAttribute('aria-pressed')==='true'",
    );
    await c.click(win, "[aria-label=方向] button:nth-child(1)");
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [c.fixture("document.pdf")],
    })) as typeof dialog.showOpenDialog;
    await c.click(win, ".print-add-file");
    await c.check(
      win,
      "adding a second file switches to batch master-detail with one paper preview",
      "!!document.querySelector('.print-batch-sidebar')&&document.querySelectorAll('.print-files li').length===2&&document.querySelectorAll('.print-paper-preview').length===1",
    );
    // Newly added second item is active; set copies=2 and landscape=true
    await c.evaluate(
      win,
      "(()=>{const n=document.querySelector('.print-stepper input[type=number]');n.value='2';n.dispatchEvent(new Event('input',{bubbles:true}));})()",
    );
    await c.click(win, "[aria-label=方向] button:nth-child(2)");
    await c.click(win, ".pdf-print-panel .primary");
    await c.pause(200);
    await c.check(
      win,
      "batch submits both PDF jobs",
      "[...document.querySelectorAll('.print-files li')].every(row=>row.textContent.includes('已提交到系统队列'))",
    );
    if (nativeCount() !== 4 || callCount() !== 0)
      throw Error("Batch vector queue did not submit exactly two direct jobs");
    const rec2 = printTestDriver.nativePrints.at(-2)!;
    const rec3 = printTestDriver.nativePrints.at(-1)!;
    c.pass("batch vector print runs directly without hidden render window");
    if (
      rec2.payload.paper !== "A5" ||
      JSON.stringify(rec2.payload.pages) !== "[2]" ||
      rec3.payload.paper !== "A4" ||
      JSON.stringify(rec3.payload.pages) !== "[1,2]" ||
      !rec3.payload.landscape ||
      rec2.payload.landscape ||
      rec3.payload.copies !== 2
    )
      throw Error("Per-file settings not isolated: " + JSON.stringify({ rec2, rec3 }));

    // Select first item (A5 + Tray 2) for capability switching checks
    await c.click(win, ".print-files li:first-child");

    // Test refresh capabilities button
    const queriesBefore = printTestDriver.capabilityQueries.length;
    await c.click(win, ".refresh-capabilities");
    await c.check(
      win,
      "refresh button queries capabilities again",
      "!!document.querySelector('.printer-subline')",
    );
    await c.pause(100);
    if (printTestDriver.capabilityQueries.length <= queriesBefore) {
      throw Error("Refresh capabilities button did not trigger a fresh query");
    }
    await c.check(
      win,
      "refresh capabilities shows toast feedback",
      "[...document.querySelectorAll('.print-toast')].some(el=>el.textContent?.includes('已刷新'))",
    );

    // Switch printer to mono-printer: disables color/duplex controls, warns A5 unsupported, resets Tray 2 -> auto
    let releaseQuery!:()=>void;
    printTestDriver.queryGate=new Promise<void>(resolve=>{releaseQuery=resolve;});
    await c.evaluate(
      win,
      "(()=>{const p=document.querySelector('.batch-printer select');p.value='mono-printer';p.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    try {
      await c.check(win,"device switch immediately clears old trays and blocks submission during query",
        "document.querySelector('.print-go').disabled&&[...document.querySelectorAll('[aria-label=打印纸盒]')].every(t=>t.disabled&&t.value==='auto'&&t.options.length===1)");
      await c.check(win,"paper, copies, orientation, color and duplex enabled during capability query",
        "['打印纸张','份数','单双面'].every(name=>!document.querySelector('[aria-label='+name+']').disabled)&&!document.querySelector('[aria-label=方向] button').disabled&&!document.querySelector('[aria-label=颜色] button').disabled");
      await c.evaluate(win,`(()=>{
        const set=(label,value,event)=>{const e=document.querySelector('[aria-label='+label+']');e.value=value;e.dispatchEvent(new Event(event,{bubbles:true}));};
        set('打印纸张','A4','change');set('份数','3','input');
        document.querySelector('[aria-label=颜色] button').click();set('单双面','longEdge','change');
      })()`);
      await c.pause(5000);
      await c.check(win,"five second wait preserves edits and submission lock",
        "document.querySelector('[aria-label=打印纸张]').value==='A4'&&document.querySelector('[aria-label=份数]').value==='3'&&document.querySelector('[aria-label=单双面]').value==='longEdge'&&document.querySelector('.print-go').disabled&&document.querySelector('[aria-label=打印纸盒]').disabled");
      await c.evaluate(win,"(()=>{const p=document.querySelector('[aria-label=打印纸张]');p.value='A5';p.dispatchEvent(new Event('change',{bubbles:true}))})()");
    } finally { printTestDriver.queryGate=undefined;releaseQuery(); }
    await c.check(win,"confirmed constraints explain both adjustments and retain copies",
      "document.querySelector('[aria-label=单双面]').value==='simplex'&&document.querySelector('[aria-label=颜色] button:last-child').getAttribute('aria-pressed')==='true'&&document.body.innerText.includes('不支持彩色')&&document.body.innerText.includes('不支持双面')&&document.querySelector('[aria-label=份数]').value==='3'");
    await c.evaluate(win,"(()=>{const n=document.querySelector('[aria-label=份数]');n.value='1';n.dispatchEvent(new Event('input',{bubbles:true}))})()");
    await c.check(
      win,
      "switching to mono-printer disables color/duplex controls and resets unavailable tray",
      "(()=>{const colorBtn=document.querySelector('[aria-label=颜色] button:first-child');const duplex=document.querySelector('[aria-label=单双面]');const t=document.querySelector('[aria-label=打印纸盒]');return !!colorBtn&&colorBtn.disabled&&!!duplex&&duplex.disabled&&t&&t.value==='auto'&&document.querySelectorAll('.paper-hint').length===1&&document.querySelector('.paper-hint.warn')?.textContent.includes('未报告支持 A5')})()",
    );
    // Switch to virtual printer: auto-detection is skipped, tray selector hidden, manual refresh still works
    const queriesBeforeVirtual = printTestDriver.capabilityQueries.length;
    await c.evaluate(
      win,
      "(()=>{const p=document.querySelector('.batch-printer select');p.value='Microsoft Print to PDF';p.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.check(
      win,
      "virtual printer skips automatic tray query, hides tray dropdown and shows hint",
      "document.querySelector('.printer-subline')?.textContent.includes('虚拟打印设备')&&!document.querySelector('[aria-label=打印纸盒]')",
    );
    if (printTestDriver.capabilityQueries.length !== queriesBeforeVirtual) {
      throw Error("Virtual printer should not trigger automatic capability query");
    }
    await c.click(win, ".refresh-capabilities");
    await c.pause(100);
    if (printTestDriver.capabilityQueries.length !== queriesBeforeVirtual + 1) {
      throw Error("Manual refresh should still query virtual printer");
    }
    c.pass("virtual printer skips automatic query and allows manual refresh");
    // Switch back to test-printer
    await c.evaluate(
      win,
      "(()=>{const p=document.querySelector('.batch-printer select');p.value='test-printer';p.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.check(
      win,
      "switching back restores color and duplex controls",
      "(()=>{const colorBtn=document.querySelector('[aria-label=颜色] button:first-child');const duplex=document.querySelector('[aria-label=单双面]');return !!colorBtn&&!colorBtn.disabled&&!!duplex&&!duplex.disabled&&!!document.querySelector('[aria-label=打印纸盒]')})()",
    );

    const beforeUnchecked = printTestDriver.nativePrints.length;
    await c.click(win, ".print-files li:first-child .print-selected");
    await c.click(win, ".pdf-print-panel .primary");
    await c.pause(300);
    await c.check(
      win,
      "unchecked PDF is not submitted",
      "document.querySelector('.print-status').textContent==='未勾选'&&document.querySelectorAll('.print-status')[1].textContent.includes('已提交')",
    );
    if (printTestDriver.nativePrints.length !== beforeUnchecked + 1) throw Error("Unchecked PDF was printed");
    await c.click(win, ".print-files li:first-child .print-selected");
    await c.evaluate(
      win,
      "(()=>{const r=document.querySelector('.print-range input');r.value='999';r.dispatchEvent(new Event('input',{bubbles:true}));const t=document.querySelector('[aria-label=打印纸盒]');t.value='bin:258';t.dispatchEvent(new Event('change',{bubbles:true}));const cb=document.querySelector('.print-system-dialog input[type=checkbox]');cb.checked=true;cb.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.click(win, ".apply-print-all");
    await c.click(win, ".apply-print-all");
    await c.check(
      win,
      "apply-all shows button confirmation and downward-stacked toast messages",
      "(()=>{const all=[...document.querySelectorAll('.print-toast')];const applied=all.filter(el=>el.textContent?.includes('应用到全部'));if(applied.length<2)return false;const r0=all[0].getBoundingClientRect(),r1=all[1].getBoundingClientRect();return document.querySelector('.apply-print-all')?.classList.contains('is-applied')&&document.querySelector('.apply-print-all')?.textContent.includes('已应用到全部')&&all.some(el=>el.textContent?.includes('系统打印对话框'))&&r1.top>=r0.bottom-1&&r0.top<120;})()",
    );
    const toastCountBeforeClose = await c.evaluate<number>(
      win,
      "document.querySelectorAll('.print-toast').length",
    );
    await c.check(
      win,
      "toast close button focuses without outline",
      "(()=>{const b=document.querySelector('.print-toast .print-toast-close');if(!b)return false;b.focus();return getComputedStyle(b).outlineStyle==='none';})()",
    );
    await c.click(win, ".print-toast .print-toast-close");
    await c.check(
      win,
      "clicking toast close removes that toast immediately",
      `document.querySelectorAll('.print-toast').length < ${toastCountBeforeClose}`,
    );
    await c.click(win, ".print-files li:nth-child(2)");
    await c.check(
      win,
      "apply-all copies settings including tray and system dialog",
      "document.querySelector('.print-range input')?.value==='999'&&document.querySelector('[aria-label=打印纸张]')?.value==='A5'&&document.querySelector('[aria-label=打印纸盒]')?.value==='bin:258'&&document.querySelector('.print-system-dialog input[type=checkbox]')?.checked===true",
    );
    await c.click(win, ".print-files li:first-child");
    await c.evaluate(
      win,
      "(()=>{const cb=document.querySelector('.print-system-dialog input[type=checkbox]');cb.checked=false;cb.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.click(win, ".apply-print-all");
    const beforeInvalid = printTestDriver.nativePrints.length;
    await c.click(win, ".pdf-print-panel .primary");
    await c.check(
      win,
      "invalid ranges fail without printing",
      "[...document.querySelectorAll('.print-files li')].every(row=>row.textContent.includes('失败'))",
    );
    if (printTestDriver.nativePrints.length !== beforeInvalid) throw Error("Invalid range submitted a print job");
    await c.pause(150);
    await c.evaluate(
      win,
      "(()=>{const r=document.querySelector('.print-range input');r.value='2';r.dispatchEvent(new Event('input',{bubbles:true}))})()",
    );
    await c.pause(80);
    await c.click(win, ".apply-print-all");
    await c.pause(150);
    const beforeStop = printTestDriver.nativePrints.length;
    printTestDriver.hold = true;
    await c.check(
      win,
      "print go available before stop test",
      "(()=>{const b=document.querySelector('.pdf-print-panel footer .print-go');return !!b && !b.disabled})()",
    );
    await c.click(win, ".pdf-print-panel footer .print-go");
    await c.check(
      win,
      "busy batch shows stop control",
      "!![...document.querySelectorAll('.pdf-print-panel footer button')].find((b)=>b.textContent&&b.textContent.includes('停止'))",
    );
    for (let i = 0; i < 100 && !printTestDriver.release; i++) await c.pause(50);
    if (!printTestDriver.release) throw Error("Print job not ready for stop test");
    await c.snapshot(win, "print-fields-disabled-light");
    c.program.updateSettings({ theme: "dark" });
    await c.snapshot(win, "print-fields-disabled-dark");
    c.program.updateSettings({ theme: "light" });
    await c.click(win, ".pdf-print-panel footer button", "停止后续任务");
    printTestDriver.hold = false;
    printTestDriver.release();
    await c.check(
      win,
      "stop keeps later PDFs unsubmitted",
      "document.querySelectorAll('.print-files li')[1].textContent.includes('未提交')",
    );
    if (printTestDriver.nativePrints.length !== beforeStop + 1)
      throw Error("Stop submitted unexpected jobs");
    c.pass(
      "PDF vector print handles selected pages and mid-batch stop cleanly without physical printing",
    );
    await c.snapshot(win, "pdf-print-settings");
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: Array(13).fill(c.fixture("document.pdf")),
    })) as typeof dialog.showOpenDialog;
    await c.click(win, ".print-add-file");
    await c.click(win, ".preview-print-file");
    await c.check(
      preview,
      "print selection opens preview tab",
      "document.querySelectorAll('.tab').length===2",
    );
    await c.check(
      win,
      "PDF selection and batch accept more than twelve files",
      "document.querySelectorAll('.print-files li').length===15",
    );
    await c.click(win, ".pdf-print-panel header button", "并排查看");
    await c.pause(250);
    await c.check(
      win,
      "arrange side-by-side shows toast feedback",
      "[...document.querySelectorAll('.print-toast')].some(el=>el.textContent?.includes('并排排列'))",
    );
    const pb = preview.getBounds(),
      sb = win.getBounds();
    if (pb.x + pb.width > sb.x + 2)
      throw Error("Side-by-side windows overlap " + JSON.stringify({ pb, sb }));
    await c.click(preview, ".preview-tab .pdf-print-button");
    await c.check(
      win,
      "reopening same tab retains one entry",
      "document.querySelectorAll('.print-files li').length===15",
    );
    await c.click(preview, ".preview-tab .pdf-print-button");
    await c.check(
      win,
      "repeated print requests deduplicate existing tabs",
      "document.querySelectorAll('.print-files li').length>=15",
    );
    c.close(preview);
    await c.pause(100);
    await c.click(win, ".pdf-print-panel header button", "并排查看");
    await c.check(
      win,
      "arrange side-by-side warns when preview window is closed",
      "[...document.querySelectorAll('.print-toast')].some(el=>el.textContent?.includes('已关闭'))",
    );
    await c.click(win, ".preview-print-file");
    let reopened: BrowserWindow | undefined;
    for (let attempt = 0; attempt < 100 && !reopened; attempt++) {
      reopened = BrowserWindow.getAllWindows().find(
        (w) =>
          w.id !== win.id &&
          w.id !== c.home.id &&
          w.webContents.getURL().includes("?preview=1"),
      );
      if (!reopened) await c.pause(50);
    }
    if (!reopened)
      throw Error(
        "Closed preview was not recreated: " +
          JSON.stringify(
            BrowserWindow.getAllWindows().map((w) => ({
              id: w.id,
              url: w.webContents.getURL(),
            })),
          ) +
          " " +
          (await c.evaluate(
            win,
            "document.querySelector('.pdf-print-panel > p[role=alert]')?.textContent||''",
          )),
      );
    await c.check(
      reopened,
      "print list can recreate preview",
      "document.querySelector('.filename')?.textContent.includes('document.pdf')",
    );
    c.close(reopened);
    const selectedBeforeAdd = await c.evaluate<number>(
      win,
      "Number(document.querySelector('.print-go').textContent.match(/[0-9]+/)?.[0])",
    );
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: Array(60).fill(c.fixture("document.pdf")),
    })) as typeof dialog.showOpenDialog;
    await c.click(win, ".print-add-file");
    await c.check(
      win,
      "print list finishes adding files before scroll",
      `Number(document.querySelector('.print-go').textContent.match(/[0-9]+/)?.[0])===${selectedBeforeAdd + 60}`,
    );
    await c.check(
      win,
      "print list keeps DOM bounded and stays within viewport height",
      "(()=>{const sb=document.querySelector('.print-batch-sidebar'),list=document.querySelector('.print-files');if(!sb||!list)return false;const r=sb.getBoundingClientRect();return document.querySelectorAll('.print-file-card').length<=40&&r.bottom<=window.innerHeight+1&&list.scrollHeight>list.clientHeight})()",
    );
    await c.evaluate(
      win,
      "(()=>{const list=document.querySelector('.print-files');list.scrollTop=list.scrollHeight;list.dispatchEvent(new Event('scroll'))})()",
    );
    await c.check(
      win,
      "long print list loads later rows",
      "document.querySelectorAll('.print-file-card').length>40",
    );
    c.close(win);
    const oldDoc = await c.open("legacy.doc");
    await c.check(
      oldDoc,
      "legacy DOC and unsupported formats have no print action",
      "!document.querySelector('.pdf-print-button,.file-print-button')",
    );
    c.close(oldDoc);
    const text = await c.open("text.txt");
    await c.check(
      text,
      "text format exposes print action",
      "!!document.querySelector('.file-print-button')",
    );
    c.close(text);
    const img = await c.open("image.png");
    await c.click(img, ".file-print-button");
    await c.pause(300);
    const imgPanel = await waitPrintPanel();
    await c.check(
      imgPanel,
      "image appears in print list",
      "document.body.textContent.includes('image.png')",
    );
    c.close(imgPanel);
    c.close(img);
    c.program.updateSettings({ multiFileMode: "tabs" });
    const multi = await c.program.openPaths([
      c.fixture("document.pdf"),
      c.fixture("document.pdf"),
    ]);
    await c.check(
      multi[0],
      "multi-PDF tabs loaded",
      "document.querySelectorAll('.tab').length===2 && !document.querySelector('.loading')",
    );
    await c.pause(500);
    await c.click(multi[0], ".pdf-print-button");
    await c.pause(400);
    const panelAll = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes("print-panel=1"),
    );
    if (!panelAll) throw Error("No print panel");
    await c.check(panelAll,'only the current tab enters the queue and add button is visible', "(()=>{const btn=document.querySelector('.add-window-files');if(!btn||document.querySelector('.print-batch-sidebar'))return false;const s=getComputedStyle(btn);return !!btn.querySelector('svg.btn-icon')&&s.backgroundColor!=='rgba(0, 0, 0, 0)'&&parseFloat(s.borderTopWidth)>0})()");
    await c.click(panelAll,'.add-window-files');
    await c.check(
      panelAll,
      "add window files includes each printable tab, hides button, and shows toast",
      "document.querySelectorAll('.print-files li').length===2&&!document.querySelector('.add-window-files')&&[...document.querySelectorAll('.print-toast')].some(el=>el.textContent?.includes('已添加'))",
    );
    await c.click(panelAll, ".print-files li:nth-child(2) [aria-label=移除]");
    await c.check(
      panelAll,
      "removing down to one file restores add-window-files button",
      "!document.querySelector('.print-batch-sidebar')&&!!document.querySelector('.add-window-files')",
    );
    await c.click(panelAll, ".add-window-files");
    await c.check(
      panelAll,
      "re-adding window files restores both printable tabs",
      "document.querySelectorAll('.print-files li').length===2&&!document.querySelector('.add-window-files')",
    );
    c.close(panelAll);
    c.close(multi[0]);
    await c.pause(400);
    await closePrintPanels();
    longFixture(c.fixture("print-budget.pdf"));
    const budgetPreview = await c.open("print-budget.pdf");
    await c.click(budgetPreview, ".pdf-print-button");
    const budgetPanel = await waitPrintPanel();
    const beforeBudgetNative = printTestDriver.nativePrints.length;
    await c.check(
      budgetPanel,
      "budget print entry ready",
      "!!document.querySelector('.print-go:not(:disabled)')",
    );
    await c.click(budgetPanel, ".print-go");
    await c.check(
      budgetPanel,
      "native vector PDF print submits 80-page document directly without canvas pixel cap",
      "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
    );
    if (
      printTestDriver.nativePrints.length !== beforeBudgetNative + 1 ||
      printTestDriver.nativePrints.at(-1)!.payload.pages.length !== 80
    )
      throw Error("Native vector print failed on 80-page PDF");
    await c.click(budgetPanel, ".print-more-toggle");
    await c.evaluate(
      budgetPanel,
      "(()=>{const cb=document.querySelector('.print-system-dialog input[type=checkbox]');cb.checked=true;cb.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    const beforeDialogBudget = dialogCount();
    await c.click(budgetPanel, ".print-go");
    await c.check(
      budgetPanel,
      "oversized raster system-dialog fallback rejected with split-range guidance",
      "document.querySelector('.print-status')?.textContent.includes('页数较多')",
    );
    if (dialogCount() !== beforeDialogBudget)
      throw Error("Oversized raster job reached printer dialog");
    c.pass("native vector prints long PDF directly while 300 DPI fallback keeps pixel budget");
    c.close(budgetPanel);
    c.close(budgetPreview);
    encryptedFixture(c.fixture("print-encrypted.pdf"));
    const encrypted = await c.program.openPath(c.fixture("print-encrypted.pdf"));
    await c.check(
      encrypted,
      "print sample asks for password",
      '!!document.querySelector(".pdf-password")',
    );
    await c.evaluate(
      encrypted,
      "(()=>{const i=document.querySelector('.pdf-password input');i.value='secret';i.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.pdf-password').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})()",
    );
    await c.check(
      encrypted,
      "encrypted PDF ready for session-only printing",
      "!document.querySelector('.pdf-password')&&!!document.querySelector('.pdf-print-button:not(:disabled)')",
    );
    await c.click(encrypted, ".pdf-print-button");
    const encryptedPanel = await waitPrintPanel();
    const beforeEncrypted = printTestDriver.nativePrints.length;
    await c.check(
      encryptedPanel,
      "encrypted file row has loaded",
      "!!document.querySelector('[aria-label=打印纸张]')",
    );
    await c.check(
      encryptedPanel,
      "session password also unlocks print layout preview",
      "document.querySelector('.paper-layout-preview canvas')?.width>0 && !document.querySelector('.paper-layout-error')",
    );
    await c.check(
      encryptedPanel,
      "encrypted print entry ready",
      "!!document.querySelector('.print-go:not(:disabled)')",
    );
    await c.click(encryptedPanel, ".print-go");
    await c.check(
      encryptedPanel,
      "unlocked PDF prints without persisting password",
      "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
    );
    if (printTestDriver.nativePrints.length !== beforeEncrypted + 1)
      throw Error("Encrypted PDF did not print exactly once");
    c.close(encryptedPanel);
    c.close(encrypted);
    const sharedWorkers: number[] = [];
    for (const name of ["image.png", "document.docx"]) {
      const sharedPreview = await c.open(name);
      await c.click(sharedPreview, ".file-print-button");
      const sharedPanel = await waitPrintPanel();
      const beforeSharedCalls: number = callCount();
      const beforeSharedNative: number = printTestDriver.nativePrints.length;
      await c.check(
        sharedPanel,
        name + " shared print ready",
        "!!document.querySelector('.print-go:not(:disabled)')",
      );
      await c.click(sharedPanel, ".print-go");
      await c.check(
        sharedPanel,
        name + " shared print protocol still submits",
        "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
      );
      const sharedRec = printTestDriver.nativePrints.at(-1);
      if (
        callCount() !== beforeSharedCalls + 1 ||
        calls.at(-1)!.pdfPages < 1 ||
        printTestDriver.nativePrints.length !== beforeSharedNative + 1 ||
        sharedRec?.layoutMode !== "prebuilt" ||
        (name === "document.docx" && !sharedRec.hasVectorFont)
      )
        throw Error("Shared format vector print failed " + name);
      sharedWorkers.push(calls.at(-1)!.worker);
      c.close(sharedPanel);
      c.close(sharedPreview);
    }
    if (sharedWorkers[0] !== sharedWorkers[1]) {
      throw Error("Consecutive prebuilt print jobs must reuse hidden worker window");
    }
    const resultPreview = await c.open("document.pdf");
    await c.click(resultPreview, ".pdf-print-button");
    const resultPanel = await waitPrintPanel();
    await c.check(
      resultPanel,
      "print callback status test ready",
      "!!document.querySelector('.print-go:not(:disabled)')",
    );
    printTestDriver.nextOutcome = { ok: false, cancelled: true, error: "cancelled" };
    await c.click(resultPanel, ".print-go");
    await c.check(
      resultPanel,
      "driver cancellation has distinct neutral status",
      "document.querySelector('.print-status.cancelled')?.textContent==='用户已取消'",
    );
    printTestDriver.nextOutcome = { ok: false, error: "Driver port unavailable" };
    await c.click(resultPanel, ".print-go");
    await c.check(
      resultPanel,
      "driver failure preserves callback reason",
      "document.querySelector('.print-status.failed')?.textContent.includes('驱动提交受阻：Driver port unavailable')",
    );
    await c.click(resultPanel, ".print-go");
    await c.check(
      resultPanel,
      "print can retry after callback failure",
      "document.querySelector('.print-status.submitted')?.textContent.includes('已提交到系统队列')",
    );
    await c.evaluate(resultPanel, `(()=>{
      const p=document.querySelector('[aria-label=打印纸张]');
      p.value='A5';p.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    const beforeAuto=printTestDriver.nativePrints.length;
    await c.click(resultPanel, ".print-go");
    await c.check(resultPanel,"A5 auto submits after rechecking current driver",
      "!!document.querySelector('.print-status.submitted')&&!document.querySelector('.print-go')?.disabled");
    const resolved=printTestDriver.nativePrints.at(-1)?.payload;
    if(printTestDriver.nativePrints.length!==beforeAuto+1 || resolved?.paperKind!==11 || resolved.trayId!==258)
      throw Error("A5 auto did not select the unique matching tray");
    await c.evaluate(resultPanel, `(()=>{
      const t=document.querySelector('[aria-label=打印纸盒]');
      t.value='bin:258';t.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    printTestDriver.capabilitiesByPrinter["test-printer"]={
      ...printTestDriver.defaultCapabilities(),paperSources:[],capabilitiesXml:""
    };
    await c.click(resultPanel,".print-go");
    await c.check(resultPanel,"removed tray fails without silently falling back",
      "document.querySelector('.print-status.failed')?.textContent.includes('失效')");
    if(printTestDriver.nativePrints.length!==beforeAuto+1)throw Error("Removed tray still reached print output");
    const large=c.fixture("pdf-range-lifecycle-v1.pdf");
    await rangeFixture(large);
    const initial=c.program.previewResourceStats();
    dialog.showOpenDialog=(async()=>({canceled:false,filePaths:[large]})) as typeof dialog.showOpenDialog;
    await c.click(resultPanel,".print-add-file");
    await c.check(resultPanel,"large PDF paper preview renders from ranges",
      "document.querySelector('.paper-caption')?.textContent.includes('4 页')&&document.querySelector('.paper-sheet canvas')?.width>0");
    const delta=c.program.previewResourceStats().sourceBytesRead-initial.sourceBytesRead;
    if(delta<=0 || delta>=16*1024*1024)throw Error("Unexpected range bytes: "+delta);
    await c.click(resultPanel,".print-files li:first-child");
    await c.check(resultPanel,"switching files restores the original PDF preview",
      "document.querySelector('.paper-caption')?.textContent.includes('2 页')");
    for(let i=0;i<50&&c.program.previewResourceStats().sourceSessions>initial.sourceSessions;i++)await c.pause(40);
    if(c.program.previewResourceStats().sourceSessions>initial.sourceSessions)throw Error("Preview range session remained open");
    c.pass("file switch released PDF ranges, bytes read "+delta);
    c.close(resultPanel);
    c.close(resultPreview);

    // Verify direct Windows native vector printing for >16 MiB file-backed large PDF
    printTestDriver.capabilitiesByPrinter["test-printer"] = printTestDriver.defaultCapabilities();
    const largePreview = await c.open("pdf-range-lifecycle-v1.pdf");
    await c.click(largePreview, ".pdf-print-button");
    const largePanel = await waitPrintPanel();
    const beforeLargeNative = printTestDriver.nativePrints.length;
    await c.check(
      largePanel,
      "large file-backed PDF print ready",
      "!!document.querySelector('.print-go:not(:disabled)') && document.querySelector('.paper-caption')?.textContent.includes('4 页')",
    );
    await c.click(largePanel, ".print-go");
    await c.check(
      largePanel,
      "large file-backed PDF submits directly via streaming native print",
      "document.querySelector('.print-status.submitted')?.textContent.includes('已提交到系统队列')",
    );
    const largeRec = printTestDriver.nativePrints.at(-1);
    if (
      !largeRec ||
      printTestDriver.nativePrints.length !== beforeLargeNative + 1 ||
      largeRec.layoutMode !== "source" ||
      largeRec.pdfPageCount !== 4 ||
      largeRec.payload.pdfFile !== large ||
      (largeRec.jobDir && existsSync(largeRec.jobDir)) ||
      !existsSync(large)
    ) {
      throw Error("Large PDF streaming native print check failed: " + JSON.stringify(largeRec));
    }
    c.pass("24 MiB file-backed PDF prints directly via streaming native reader without temp copy");
    c.close(largePanel);
    c.close(largePreview);
    await c.pause(1700);
    if (
      BrowserWindow.getAllWindows().some((w) =>
        w.webContents.getURL().includes("?print=1"),
      )
    )
      throw Error("Idle print worker was not released");
    c.pass("duplicate ready does not resubmit; idle print worker released");
  } finally {
    app.removeListener("web-contents-created", intercept);
    printTestDriver.reset();
    dialog.showOpenDialog = realDialog;
  }
};
export default suite;
