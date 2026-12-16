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
    paper: string;
    paperKind: number;
    tray: string;
    trayId?: number;
    pages: number;
    source: number;
    pdfPages: number;
    copies: number;
    worker: number;
    landscape: boolean;
    renderScale: number;
    jobDir: string;
    pngRatio: number;
  }> = [];
  const dialogCalls: Array<{ silent: boolean; pageSize: string; deviceName: string }> = [];
  let failed = "";
  let callbackReason: string | undefined;
  let hold = false;
  let release: (() => void) | undefined;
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
      if (hold) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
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
      const record: (typeof calls)[number] = {
        worker: wc.id,
        landscape: false,
        renderScale: data.scale,
        paper: "",
        paperKind: 0,
        tray: "auto",
        pages: data.pages,
        source: data.source,
        pdfPages: count,
        copies: 1,
        jobDir: "",
        pngRatio: 0,
      };
      calls.push(record);
      if (callbackReason) {
        const reason = callbackReason;
        callbackReason = undefined;
        const isCancelled = /^(cancelled|canceled)$/i.test(reason.trim());
        printTestDriver.nextOutcome = {
          ok: false,
          cancelled: isCancelled,
          error: reason,
        };
      }
      return buffer;
    }) as typeof wc.printToPDF;

    wc.print = (options, callback) => {
      dialogCalls.push({
        silent: Boolean(options?.silent),
        pageSize: String(options?.pageSize),
        deviceName: String(options?.deviceName),
      });
      if (callbackReason) {
        const reason = callbackReason;
        callbackReason = undefined;
        callback?.(false, reason);
      } else {
        callback?.(true, "");
      }
    };
  };
  app.on("web-contents-created", intercept);
  function syncLatestCall() {
    const rec = printTestDriver.nativePrints.at(-1);
    const call = calls.at(-1);
    if (!rec || !call) return;
    call.paper = rec.payload.paper;
    call.paperKind = rec.payload.paperKind;
    call.tray = rec.payload.tray;
    call.trayId = rec.payload.trayId;
    call.landscape = rec.payload.landscape;
    call.copies = rec.payload.copies;
    call.jobDir = rec.jobDir;
    call.pngRatio = rec.pages[0] ? rec.pages[0].width / rec.pages[0].height : 0;
  }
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
    c.program.updateSettings({ printEntry: "current", multiFileMode: "windows" });
    const preview = await c.open("document.pdf");
    await c.click(preview, ".pdf-print-button");
    const win = await waitPrintPanel();
    await c.check(
      win,
      "printEntry current opens single-file layout directly without batch chrome",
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
      "(()=>{const ws=document.querySelector('.print-workspace'),top=document.querySelector('.print-top');if(!ws||!top)return false;const t=top.getBoundingClientRect();return ws.scrollWidth<=ws.clientWidth+1&&[...document.querySelectorAll('.print-top-actions button')].every(b=>b.getBoundingClientRect().right<=t.right+1)})()",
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
      "print scale and page order controls exist inside more options",
      "!!document.querySelector('[aria-label=打印缩放]') && !!document.querySelector('[aria-label=打印页序]') && document.body.textContent.includes('适合纸张') && document.body.textContent.includes('仅缩小')",
    );
    await c.check(
      win,
      "system printer queue button present",
      "!!document.querySelector('.open-print-queue')",
    );
    // Select A5 + Tray 1 (loaded A4) -> verify mismatch warning suggests Tray 2 with quick fix
    await c.evaluate(
      win,
      "(()=>{const s=document.querySelector('[aria-label=打印纸张]');s.value='A5';s.dispatchEvent(new Event('change',{bubbles:true}));const t=document.querySelector('[aria-label=打印纸盒]');t.value='bin:259';t.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.check(
      win,
      "mismatch hint warns when A5 selected with Tray 1 loaded A4 and suggests Tray 2",
      "(()=>{const hints=document.querySelectorAll('.paper-hint');const h=document.querySelector('.paper-hint.warn');const fix=[...document.querySelectorAll('.warn-action')].some(b=>b.textContent.includes('纸盒 2'));return hints.length===1&&!document.querySelector('.paper-chip')&&!!h&&h.textContent.includes('纸盒 1')&&h.textContent.includes('纸盒 2')&&fix})()",
    );
    await c.click(win, ".print-go");
    await c.check(win,"known paper mismatch stops silent submission",
      "document.querySelector('.print-status.failed')?.textContent.includes('不一致')");
    if (printTestDriver.nativePrints.length || calls.length) throw Error("Conflict reached print output");
    // Click quick-fix button to switch to Tray 2 (loaded A5) and submit through mocked native Windows DEVMODE path
    await c.click(win, ".warn-action", "切到纸盒 2");
    await c.click(win, ".pdf-print-panel .primary");
    await c.check(
      win,
      "A5 PDF submitted",
      "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
    );
    if(enumerations<2)throw Error("Submission must re-enumerate");
    syncLatestCall();
    if (
      failed ||
      calls[0]?.paper !== "A5" ||
      calls[0]?.paperKind !== 11 ||
      calls[0]?.trayId !== 258 ||
      calls[0]?.pages !== 2 ||
      calls[0]?.pdfPages !== 2 ||
      Math.abs(calls[0]!.pngRatio - 148 / 210) > 0.03
    )
      throw Error(
        "A5 all-page native DEVMODE validation " + JSON.stringify(calls) + " " + failed,
      );
    if (calls[0]!.jobDir && existsSync(calls[0]!.jobDir)) {
      throw Error("Native print temp folder was not cleaned up: " + calls[0]!.jobDir);
    }
    c.pass("A5 + Tray 2 submits native paperKind=11, trayId=258 and cleans up temp dir");

    // Verify system print dialog fallback routes to wc.print({ silent: false })
    await c.evaluate(
      win,
      "(()=>{const cb=document.querySelector('.print-system-dialog input[type=checkbox]');cb.checked=true;cb.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    const nativeBeforeDialog = printTestDriver.nativePrints.length;
    await c.click(win, ".pdf-print-panel .primary");
    await c.check(
      win,
      "system dialog fallback submits through wc.print",
      "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
    );
    if (
      printTestDriver.nativePrints.length !== nativeBeforeDialog ||
      dialogCalls.length !== 1 ||
      dialogCalls[0]!.silent !== false ||
      dialogCalls[0]!.pageSize !== "A5"
    )
      throw Error("System dialog fallback did not route to silent:false: " + JSON.stringify(dialogCalls));
    c.pass("system print dialog toggle routes to wc.print({ silent: false })");
    await c.evaluate(
      win,
      "(()=>{const cb=document.querySelector('.print-system-dialog input[type=checkbox]');cb.checked=false;cb.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );

    // Selected page + actual size
    await c.click(win, ".print-range-custom");
    await c.evaluate(
      win,
      "(()=>{const r=document.querySelector('.print-range input');r.value='2';r.dispatchEvent(new Event('input',{bubbles:true}));const s=document.querySelector('[aria-label=打印缩放]');s.value='actual';s.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.click(win, ".pdf-print-panel .primary");
    await c.pause(400);
    await c.check(
      win,
      "selected page printed",
      "document.querySelector('.print-status')?.textContent.includes('已提交到系统队列')",
    );
    syncLatestCall();
    if (
      calls[1]?.pages !== 1 ||
      calls[1]?.source !== 2 ||
      calls[1]?.pdfPages !== 1
    )
      throw Error("Page range " + JSON.stringify(calls));
    if (Math.abs(calls[1].renderScale - 150 / 72) > 0.001)
      throw Error("Actual size must preserve 150 DPI original scale");
    c.pass("actual-size print retains scale and clips to printable paper area");
    await c.evaluate(
      win,
      "(()=>{const s=document.querySelector('[aria-label=打印缩放]');s.value='fit';s.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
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
    await c.pause(400);
    await c.check(
      win,
      "batch submits both PDF jobs",
      "[...document.querySelectorAll('.print-files li')].every(row=>row.textContent.includes('已提交到系统队列'))",
    );
    if (calls.length !== 4)
      throw Error("Batch queue did not submit exactly two jobs");
    if (calls[2].worker !== calls[3].worker)
      throw Error("Consecutive batch files must reuse the hidden print window");
    const rec2 = printTestDriver.nativePrints.at(-2)!;
    const rec3 = printTestDriver.nativePrints.at(-1)!;
    c.pass("batch reuses hidden print window with isolated A5/A4 layouts");
    if (
      rec2.payload.paper !== "A5" ||
      calls[2].source !== 2 ||
      calls[2].pages !== 1 ||
      rec3.payload.paper !== "A4" ||
      !rec3.payload.landscape ||
      rec2.payload.landscape ||
      calls[3].pages !== 2 ||
      rec3.payload.copies !== 2
    )
      throw Error("Per-file settings not isolated: " + JSON.stringify({ calls, rec2, rec3 }));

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

    await c.click(win, ".print-files li:first-child .print-selected");
    await c.click(win, ".pdf-print-panel .primary");
    await c.pause(300);
    await c.check(
      win,
      "unchecked PDF is not submitted",
      "document.querySelector('.print-status').textContent==='未勾选'&&document.querySelectorAll('.print-status')[1].textContent.includes('已提交')",
    );
    if (Number(calls.length) !== 5) throw Error("Unchecked PDF was printed");
    await c.click(win, ".print-files li:first-child .print-selected");
    calls.pop();
    await c.evaluate(
      win,
      "(()=>{const r=document.querySelector('.print-range input');r.value='999';r.dispatchEvent(new Event('input',{bubbles:true}));const t=document.querySelector('[aria-label=打印纸盒]');t.value='bin:258';t.dispatchEvent(new Event('change',{bubbles:true}));const cb=document.querySelector('.print-system-dialog input[type=checkbox]');cb.checked=true;cb.dispatchEvent(new Event('change',{bubbles:true}))})()",
    );
    await c.click(win, ".apply-print-all");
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
    await c.click(win, ".pdf-print-panel .primary");
    await c.check(
      win,
      "invalid ranges fail without printing",
      "[...document.querySelectorAll('.print-files li')].every(row=>row.textContent.includes('失败'))",
    );
    if (calls.length !== 4) throw Error("Invalid range submitted a print job");
    await c.pause(150);
    await c.evaluate(
      win,
      "(()=>{const r=document.querySelector('.print-range input');r.value='2';r.dispatchEvent(new Event('input',{bubbles:true}))})()",
    );
    await c.pause(80);
    await c.click(win, ".apply-print-all");
    await c.pause(150);
    hold = true;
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
    for (let i = 0; i < 100 && !release; i++) await c.pause(50);
    if (!release) throw Error("Print job not ready for stop test");
    await c.snapshot(win, "print-fields-disabled-light");
    c.program.updateSettings({ theme: "dark" });
    await c.snapshot(win, "print-fields-disabled-dark");
    c.program.updateSettings({ theme: "light" });
    const heldWorker = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes("?print=1"),
    );
    if (!heldWorker) throw Error("Missing active print worker");
    await c.evaluate(
      heldWorker,
      "window.localPreview.printReady('late failure','old-task-token')",
    );
    await c.evaluate(
      heldWorker,
      "window.localPreview.printReady(undefined,document.querySelector('.pdf-print-document').dataset.jobToken)",
    );
    await c.click(win, ".pdf-print-panel footer button", "停止后续任务");
    hold = false;
    release();
    await c.check(
      win,
      "stop keeps later PDFs unsubmitted",
      "document.querySelectorAll('.print-files li')[1].textContent.includes('未提交')",
    );
    if (Number(calls.length) !== 5)
      throw Error("Stop submitted unexpected jobs");
    c.pass(
      "PDF all pages and selected page render to actual print layout without physical printing",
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
    const pb = preview.getBounds(),
      sb = win.getBounds();
    if (pb.x + pb.width > sb.x + 2)
      throw Error("Side-by-side windows overlap " + JSON.stringify({ pb, sb }));
    c.program.updateSettings({ printEntry: "current" });
    await c.click(preview, ".preview-tab .pdf-print-button");
    await c.check(
      win,
      "reopening same tab retains one entry",
      "document.querySelectorAll('.print-files li').length===15",
    );
    c.program.updateSettings({ printEntry: "all" });
    await c.click(preview, ".preview-tab .pdf-print-button");
    await c.check(
      win,
      "printEntry all adds missing PDF tabs by id dedupe",
      "document.querySelectorAll('.print-files li').length>=15",
    );
    c.close(preview);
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
    const text = await c.open("text.txt");
    await c.check(
      text,
      "other formats have no print action",
      "!document.querySelector('.pdf-print-button')",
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
    c.program.updateSettings({ multiFileMode: "tabs", printEntry: "all" });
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
    if (!panelAll) throw Error("printEntry all did not open panel");
    await c.check(
      panelAll,
      "printEntry all lists every open PDF tab",
      "document.querySelectorAll('.print-files li').length===2",
    );
    c.close(panelAll);
    c.close(multi[0]);
    await c.pause(400);
    c.program.updateSettings({ printEntry: "none" });
    const noneWin = await c.open("document.pdf");
    await c.pause(300);
    await c.click(noneWin, ".pdf-print-button");
    await c.pause(400);
    const panelNone = await waitPrintPanel();
    await c.check(
      panelNone,
      "printEntry none opens without auto-adding files",
      "document.querySelectorAll('.print-files li').length===0",
    );
    c.close(panelNone);
    c.close(noneWin);
    await closePrintPanels();
    c.program.updateSettings({ printEntry: "current" });
    longFixture(c.fixture("print-budget.pdf"));
    const budgetPreview = await c.open("print-budget.pdf");
    await c.click(budgetPreview, ".pdf-print-button");
    const budgetPanel = await waitPrintPanel();
    const beforeBudget = calls.length;
    await c.check(
      budgetPanel,
      "budget print entry ready",
      "!!document.querySelector('.print-go:not(:disabled)')",
    );
    await c.click(budgetPanel, ".print-go");
    await c.check(
      budgetPanel,
      "oversized raster job rejected with split-range guidance",
      "document.querySelector('.print-status')?.textContent.includes('页数较多')",
    );
    if (calls.length !== beforeBudget)
      throw Error("Oversized raster job reached printer");
    c.pass("print pixel budget rejects long PDF without submitting a job");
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
    const beforeEncrypted = calls.length;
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
    if (calls.length !== beforeEncrypted + 1)
      throw Error("Encrypted PDF did not print exactly once");
    c.close(encryptedPanel);
    c.close(encrypted);
    for (const name of ["image.png", "document.docx"]) {
      const sharedPreview = await c.open(name);
      await c.click(sharedPreview, ".file-print-button");
      const sharedPanel = await waitPrintPanel();
      const beforeShared: number = calls.length;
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
      if (calls.length !== beforeShared + 1 || calls.at(-1)!.pdfPages < 1)
        throw Error("Shared format print failed " + name);
      c.close(sharedPanel);
      c.close(sharedPreview);
    }
    const resultPreview = await c.open("document.pdf");
    await c.click(resultPreview, ".pdf-print-button");
    const resultPanel = await waitPrintPanel();
    await c.check(
      resultPanel,
      "print callback status test ready",
      "!!document.querySelector('.print-go:not(:disabled)')",
    );
    callbackReason = "cancelled";
    await c.click(resultPanel, ".print-go");
    await c.check(
      resultPanel,
      "driver cancellation has distinct neutral status",
      "document.querySelector('.print-status.cancelled')?.textContent==='用户已取消'",
    );
    callbackReason = "Driver port unavailable";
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
    await c.pause(1700);
    if (
      BrowserWindow.getAllWindows().some((w) =>
        w.webContents.getURL().includes("?print=1"),
      )
    )
      throw Error("Idle print worker was not released");
    c.pass("duplicate ready does not resubmit; idle print worker released");
    c.program.updateSettings({ printEntry: "all" });
  } finally {
    app.removeListener("web-contents-created", intercept);
    printTestDriver.reset();
    dialog.showOpenDialog = realDialog;
  }
};
export default suite;
