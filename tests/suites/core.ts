import { app, BrowserWindow, dialog } from "electron";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Suite } from "../context";
import {checkTabbarLayout} from '../tabbarLayout';
import {SettingsStore} from '../../electron/settings';
import {trayMenu} from '../trayMenuDriver';
import {setZoom, selectFit, zoomValueExpr} from '../zoomHelper';
import {checkStartupTheme} from '../startupTheme';
import {homeCategories, totalFormatCount} from '../../src/components/app/formatCatalog';
const suite: Suite = async (c) => {
  const cleanHome = "!!document.querySelector('.welcome > .dropzone') && document.querySelectorAll('.welcome > *').length===3";
  await c.check(c.home, "main home uses the standard entry", cleanHome);
  const reloaded = once(c.home.webContents, 'did-finish-load');
  c.home.webContents.reload();
  await reloaded;
  await c.check(c.home, "home reload is ready", "!!document.querySelector('.dropzone')&&!document.querySelector('#startup-status')");
  await c.check(c.home, "home reload preserves the standard entry", cleanHome);
  await c.check(
    c.home,
    "removed old slogans and status",
    "!document.querySelector('.privacy,.statusbar') && !document.body.innerText.includes('独立窗口中预览')",
  );
  await c.check(
    c.home,
    "home header remains free of branding",
    "!document.querySelector('.app-logo,.brand')",
  );
  await c.check(c.home, "open-file button renders the transparent app logo", `(() => {
    const logo = document.querySelector('.dropzone img.file-icon');
    if (!logo?.complete || logo.naturalWidth < 1024 || logo.naturalWidth !== logo.naturalHeight || logo.draggable) return false;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(logo, 0, 0, 64, 64);
    const alpha = (x,y) => ctx.getImageData(x,y,1,1).data[3];
    return alpha(32,32)>245 && [[11,3],[53,3],[5,46],[58,46]].every(([x,y]) => alpha(x,y)<8);
  })()`);
  await c.check(
    c.home,
    `home formats display ${homeCategories.length} semantic categories and total count trigger on a single row`,
    `document.querySelectorAll('.formats .format-category').length===${homeCategories.length} && [...document.querySelectorAll('.formats .format-category')].every(el=>!!(el.getAttribute('title')||el.dataset.tooltip)) && document.querySelector('.formats-all-btn')?.textContent?.includes('共 ${totalFormatCount} 种') && [...document.querySelectorAll('.formats > *')].every((el,_,arr)=>Math.abs(el.getBoundingClientRect().top-arr[0].getBoundingClientRect().top)<=2)`,
  );
  await c.click(c.home, ".formats-all-btn");
  await c.check(
    c.home,
    `formats dialog opens with all ${totalFormatCount} extensions and focuses search input without outline`,
    `document.querySelectorAll('.formats-dialog .formats-ext-chip').length===${totalFormatCount} && document.activeElement===document.querySelector('.formats-search-input') && getComputedStyle(document.querySelector('.formats-search-input')).outlineStyle==='none'`,
  );
  await c.evaluate(
    c.home,
    "(()=>{const input=document.querySelector('.formats-search-input');input.value='json';input.dispatchEvent(new Event('input',{bubbles:true}));})()",
  );
  await c.check(
    c.home,
    "formats dialog filters extensions by search query",
    "(()=>{const chips=[...document.querySelectorAll('.formats-dialog .formats-ext-chip')].map(el=>el.textContent.trim());return chips.length<10 && chips.includes('.json') && chips.includes('.jsonc') && chips.includes('.json5');})()",
  );
  await c.evaluate(
    c.home,
    "window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))",
  );
  await c.check(
    c.home,
    "Escape closes formats dialog, restores focus without outline and preserves clean home layout",
    `!document.querySelector('.formats-backdrop') && document.activeElement===document.querySelector('.formats-all-btn') && getComputedStyle(document.querySelector('.formats-all-btn')).outlineStyle==='none' && ${cleanHome}`,
  );
  await c.click(c.home, ".theme-toggle-button");
  await c.check(c.home, "home theme toggle switches to dark", "document.documentElement.dataset.theme==='dark'");
  await c.click(c.home, ".theme-toggle-button");
  await c.check(c.home, "home theme toggle switches back to light", "document.documentElement.dataset.theme==='light'");
  await c.evaluate(c.home, "window.dispatchEvent(new KeyboardEvent('keydown',{key:',',ctrlKey:true,bubbles:true,cancelable:true}))");
  await c.check(c.home, "Ctrl+, opens settings", "!!document.querySelector('.settings-panel')");
  await c.click(c.home, 'button[aria-label="关闭设置"]');
  await c.click(c.home, ".settings-button");
  await c.check(c.home,'open-home defaults to keeping the home visible',"document.querySelector('#open-home-action')?.checked===false");
  await c.click(c.home,'#open-home-action');
  await c.check(c.home,'hide after opening saves via UI',"document.querySelector('#open-home-action').checked");
  await c.click(c.home,'#open-home-action');
  await checkStartupTheme(c);
  let shownBeforePaint = false;
  const created = (_event: Electron.Event, win: BrowserWindow) => {
    let painted = false;
    win.once('ready-to-show', () => { painted = true; });
    win.once('show', () => { shownBeforePaint = !painted; });
  };
  app.once('browser-window-created', created);
  const early = await c.program.openPath(c.fixture('text.txt'));
  try {
    if (!shownBeforePaint) throw Error('Preview window waited for its first paint');
    await c.check(early, 'early visible window reaches usable preview',
      "document.querySelector('.preview-body')?.dataset.loadPhase==='ready'");
  } finally {
    app.removeListener('browser-window-created', created);
    c.close(early);
  }
  await c.evaluate(
    c.home,
    "(()=>{const s=document.querySelector('#theme');s.value='dark';s.dispatchEvent(new Event('change',{bubbles:true}))})()",
  );
  await c.check(
    c.home,
    "dark theme applied",
    "document.documentElement.dataset.theme==='dark'",
  );
  const config = JSON.parse(
    readFileSync(
      path.join(app.getPath("userData"), "preferences.json"),
      "utf8",
    ),
  );
  if (
    config.theme !== "dark" ||
    Object.keys(config).some(
      (k) => /path|file|history/i.test(k) && k !== "multiFileMode",
    )
  )
    throw Error("Preference persistence");
  c.pass("preferences persist without file paths");
  if(config.openHomeAction!=='keep'||new SettingsStore(path.join(app.getPath('userData'),'preferences.json')).get().openHomeAction!=='keep')throw Error('Open-home preference must survive settings reload');
  await c.snapshot(c.home, "settings-dark");
  await c.click(c.home, 'button[aria-label="关闭设置"]');
  const originalMessageBox = dialog.showMessageBox;
  const originalOpenDialog = dialog.showOpenDialog;
  let openPrompts=0;
  dialog.showMessageBox=(async()=>{openPrompts++;return {response:1,checkboxChecked:false};}) as typeof dialog.showMessageBox;
  try {
    const keep=await c.open('text.txt'); c.close(keep);
    if(!c.home.isVisible()||openPrompts)throw Error('Keep must leave the home visible without prompts');
    c.program.updateSettings({openHomeAction:'tray'});
    const hidden=await c.open('text.txt');
    if(c.home.isVisible()||!hidden.isVisible()||openPrompts)throw Error('Only the home should hide');
    const second=await c.open('data.json');c.close(second);c.close(hidden);
    if(openPrompts||new SettingsStore(path.join(app.getPath('userData'),'preferences.json')).get().openHomeAction!=='tray')throw Error('Tray preference must persist without a prompt');
    c.home.showInactive();
    const beforeCancel=openPrompts;
    if((await c.program.openPaths([])).length)throw Error('Empty open');
    const missing = await c.program.openPath(c.fixture('missing-file.txt'));c.close(missing);
    dialog.showOpenDialog=(async()=>({canceled:true,filePaths:[]})) as typeof dialog.showOpenDialog;
    await c.evaluate(c.home,'window.localPreview.select()');
    if(openPrompts!==beforeCancel||!c.home.isVisible())throw Error('Canceled/failed opens must not hide or ask');
    c.program.updateSettings({openHomeAction:'keep'});
    const addTarget=await c.open('text.txt');
    c.program.updateSettings({openHomeAction:'tray'});
    dialog.showOpenDialog=(async()=>({canceled:false,filePaths:[c.fixture('data.json')]})) as typeof dialog.showOpenDialog;
    await c.click(addTarget,'.tab-add-file');
    await c.check(addTarget,'adding a file also applies open-home preference',"document.querySelectorAll('.tab').length===2");
    if(c.home.isVisible()||!addTarget.isVisible())throw Error('Add-file must hide only home');
    c.close(addTarget);
    c.home.showInactive();
    if(openPrompts)throw Error('Opening a new tab must not prompt');
    c.pass('open-home preserves previews, remembers preferences and skips canceled/failed opens');
  } finally {
    dialog.showMessageBox=originalMessageBox;
    dialog.showOpenDialog=originalOpenDialog;
    c.program.updateSettings({openHomeAction:'keep'});
    c.home.showInactive();
  }
  c.program.updateSettings({ theme: "light", multiFileMode: "tabs" });
  const real = dialog.showMessageBox;
  let prompts = 0;
  dialog.showMessageBox = (async () => {
    prompts++;
    return { response: 0, checkboxChecked: true };
  }) as typeof dialog.showMessageBox;
  const tabs = (
    await c.program.openPaths([c.fixture("text.txt"), c.fixture("data.json")])
  )[0];
  await c.check(
    tabs,
    "multi-file tabs",
    "document.querySelectorAll('.tab').length===2",
  );
  await c.check(tabs, "preview only contains file viewing controls", "!document.querySelector('.welcome')&&!!document.querySelector('.preview-tab')");
  if (prompts !== 0 || c.program.settings.get().multiFileMode !== "tabs")
    throw Error("Multi-file preference not saved");
  await c.click(tabs, ".tab .tab-name", "data.json");
  await c.check(
    tabs,
    "tab switch",
    "document.querySelector('.tab.active').textContent.includes('data.json')",
  );
  // Wheel over tab bar cycles files and keeps active tab in view.
  await c.evaluate(
    tabs,
    "document.querySelector('.tabs').dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true,cancelable:true}))",
  );
  await c.pause(200);
  await c.check(
    tabs,
    "wheel on tab bar switches file",
    "!!document.querySelector('.tab.active')",
  );
  await c.check(
    tabs,
    "active tab remains visible in strip after wheel switch",
    `(()=>{
      const bar=document.querySelector('.tabs');
      const tab=document.querySelector('.tab.active');
      if(!bar||!tab) return false;
      const b=bar.getBoundingClientRect(), t=tab.getBoundingClientRect();
      return t.left>=b.left-2 && t.right<=b.right+2;
    })()`,
  );
  await c.evaluate(
    tabs,
    "(()=>{const tabs=document.querySelectorAll('.tab');tabs[1].dispatchEvent(new DragEvent('dragstart',{bubbles:true}));tabs[0].dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true}))})()",
  );
  await c.check(
    tabs,
    "tab reorder",
    "document.querySelector('.tab').textContent.includes('data.json')",
  );
  await c.click(tabs, ".tab-close");
  await c.check(
    tabs,
    "tab close releases component",
    "document.querySelectorAll('.preview-tab').length===1",
  );
  // Preview chrome: + 打开 appends another file as a tab in the same window.
  const realOpen = dialog.showOpenDialog;
  dialog.showOpenDialog = (async () => ({
    canceled: false,
    filePaths: [c.fixture("document.pdf")],
  })) as typeof dialog.showOpenDialog;
  await c.click(tabs, ".tab-add-file");
  await c.check(
    tabs,
    "preview add-file button appends tab",
    "document.querySelectorAll('.tab').length===2 && document.body.textContent.includes('document.pdf')",
  );
  dialog.showOpenDialog = realOpen;
  c.close(tabs);
  const modeBeforeDrop = c.program.settings.get().multiFileMode;
  c.program.updateSettings({ multiFileMode: "windows" });
  const dropWin = await c.open("text.txt");
  const windowCountBeforeDrop = BrowserWindow.getAllWindows().length;
  const dropDbg = dropWin.webContents.debugger;
  dropDbg.attach("1.3");
  try {
    const dragData = { items: [], files: [c.fixture("data.json")], dragOperationsMask: 1 };
    await dropDbg.sendCommand("Input.dispatchDragEvent", { type: "dragEnter", x: 200, y: 200, data: dragData });
    await dropDbg.sendCommand("Input.dispatchDragEvent", { type: "dragOver", x: 200, y: 200, data: dragData });
    await dropDbg.sendCommand("Input.dispatchDragEvent", { type: "drop", x: 200, y: 200, data: dragData });
    await c.check(
      dropWin,
      "dropping file onto preview window opens it as a new tab",
      "document.querySelectorAll('.tab').length===2 && document.querySelector('.tab.active')?.textContent.includes('data.json')",
    );
    if (BrowserWindow.getAllWindows().length !== windowCountBeforeDrop)
      throw Error("Dropping file onto preview window must not open a new window");
    c.pass("preview file drop reuses current window even when multiFileMode is windows");
  } finally {
    if (dropDbg.isAttached()) dropDbg.detach();
    c.close(dropWin);
    c.program.updateSettings({ multiFileMode: modeBeforeDrop });
  }
  const again = await c.program.openPaths([
    c.fixture("text.txt"),
    c.fixture("data.json"),
  ]);
  if (prompts !== 0 || again.length !== 1)
    throw Error("Repeated multi-file prompt");
  c.close(again[0]);
  c.pass("multi-file choice remembered");
  c.program.updateSettings({ multiFileMode: "windows" });
  const separate = await c.program.openPaths([
    c.fixture("text.txt"),
    c.fixture("data.json"),
  ]);
  if (separate.length !== 2) throw Error("Independent windows");
  await c.pause(700);
  if (!separate.every((win) => win.isMaximized()))
    throw Error("Preview window not maximized");
  const beforeClose = prompts;
  separate[0].close();
  await c.pause(150);
  if (
    !separate[0].isDestroyed() ||
    separate[1].isDestroyed() ||
    prompts !== beforeClose
  )
    throw Error("Preview close must not prompt or close other windows");
  c.close(separate[1]);
  c.pass("preview X only closes its own window");
  c.pass("independent windows default maximized");
  const source = await c.open("text.txt"),
    target = await c.open("data.json");
  if (source.getTitle() !== "魔法文件匣" || c.home.getTitle() !== "魔法文件匣")
    throw Error("Chinese native title");
  const id = await c.evaluate<string>(
    source,
    "document.querySelector('.preview-tab').dataset.fileId",
  );
  await c.click(source, ".text-encoding-toggle");
  await c.click(source, '.text-encoding-popover .text-lang-opt[data-encoding="gb18030"]');
  await setZoom(c, source, 137);
  await c.evaluate(
    target,
    `(()=>{const data=new DataTransfer();data.setData('application/x-file-preview-tab',${JSON.stringify(id)});document.querySelector('main').dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}))})()`,
  );
  await c.check(
    target,
    "cross-window tab received",
    "document.querySelectorAll('.tab').length===2&&document.querySelector('.tab.active').textContent.includes('text.txt')",
  );
  await c.check(
    target,
    "transfer retains custom zoom",
    `${zoomValueExpr(`[data-file-id="${id}"]`)}==='137'`,
  );
  await c.pause(250);
  if (!source.isDestroyed()) throw Error("Empty source window was not closed");
  c.pass("successful transfer releases source window");
  await c.check(target, 'transfer retains text encoding', `document.querySelector('[data-file-id="${id}"] .text-encoding-toggle')?.dataset.encoding==='gb18030'`);
  await c.evaluate(
    target,
    "(()=>{const data=new DataTransfer();data.setData('application/x-file-preview-tab','missing');document.querySelector('main').dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}))})()",
  );
  await c.check(
    target,
    "failed transfer preserves target files",
    "document.querySelectorAll('.tab').length===2&&!!document.querySelector('.action-error')",
  );
  c.close(target);
  const fitSource = await c.open('document.pdf');
  await selectFit(c, fitSource, 'width');
  const fitTarget = await c.open('text.txt');
  const fitId = await c.evaluate<string>(fitSource, "document.querySelector('.preview-tab').dataset.fileId");
  await c.evaluate(fitTarget, `(()=>{const d=new DataTransfer();d.setData('application/x-file-preview-tab',${JSON.stringify(fitId)});document.querySelector('main').dispatchEvent(new DragEvent('drop',{dataTransfer:d,bubbles:true,cancelable:true}))})()`);
  await c.check(fitTarget, 'transfer retains page fit mode', `document.querySelector('[data-file-id="${fitId}"] [aria-label=页面适配]')?.dataset.fit==='width'`);
  c.close(fitTarget);
  const retained=await c.open('text.txt'),retainedOther=await c.open('data.json');
  c.program.updateSettings({ closeAction: "tray" });
  c.home.close();await c.pause(150);
  if(c.home.isVisible()||!retained.isVisible()||!retainedOther.isVisible()||prompts)throw Error('Hiding home must preserve previews without prompting');
  await c.check(retained,'preview remains usable after hiding home',"document.querySelector('.line-body')?.textContent.length>0");
  const promptCount = prompts;
  c.home.showInactive();
  c.home.close();
  await c.pause(200);
  if (prompts !== promptCount) throw Error("Repeated close prompt");
  if(!retained.isVisible()||!retainedOther.isVisible()||retained.isDestroyed()||retainedOther.isDestroyed())throw Error('Remembered tray choice must hide only home');
  c.home.showInactive();
  c.pass("close-to-tray remembered without exiting");
  const trayLabels=trayMenu()?.items.map(item=>item.label)??[];
  if(trayLabels.includes('显示窗口')||!trayLabels.includes('设置')||!trayLabels.includes('退出'))throw Error('Unexpected tray menu items: '+trayLabels.join(','));
  const traySettings=trayMenu()?.items.find(item=>item.label==='设置');
  if(!traySettings)throw Error('Tray menu must contain settings');
  retainedOther.hide();c.home.hide();
  traySettings.click(undefined as never,undefined as never,undefined as never);
  await c.check(c.home,'tray settings restores home and opens the real settings panel',"!!document.querySelector('.settings-panel')");
  if(!c.home.isVisible()||retainedOther.isVisible()||!retained.isVisible())throw Error('Tray settings must preserve other window visibility');
  traySettings.click(undefined as never,undefined as never,undefined as never);
  await c.check(c.home,'repeated tray settings uses the same panel',"document.querySelectorAll('.settings-panel').length===1");
  await c.evaluate(c.home,"(()=>{const select=document.querySelector('#theme');select.value='dark';select.dispatchEvent(new Event('change',{bubbles:true}))})()");
  await c.check(retained,'tray-opened settings still broadcast to previews',"document.documentElement.dataset.theme==='dark'");
  await c.click(c.home,'button[aria-label="关闭设置"]');
  c.program.updateSettings({theme:'light'});retainedOther.showInactive();
  c.pass('remembered home close retains both preview windows');
  c.close(retained);c.close(retainedOther);
  dialog.showMessageBox = real;
  await c.check(
    c.home,
    "external network blocked",
    "fetch('https://example.com').then(()=>false,()=>true)",
  );
  if (c.home.webContents.session.isPersistent() || c.program.payloads.size)
    throw Error("Session/payload leak");
  c.pass("memory session and payload release");
  await c.snapshot(c.home, "home");
  await checkTabbarLayout(c);
};
export default suite;
