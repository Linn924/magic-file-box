import { BrowserWindow, ipcMain, screen, dialog, app, type Session } from "electron";
import path from "node:path";
import { trusted, protectWindow } from "../security";
import { registerFiles } from "../files/transfers";
import type { PreviewFile } from "@shared/contracts";
import { isPrintableFile } from "@shared/printing";
import { getLanguageMappings, ownsPreparedFile, retainPreparedFiles, releasePreparedOwner } from '../files';

function pickPrintView(view?: PreviewFile["view"]): PreviewFile["view"] | undefined {
  if (!view) return undefined;
  const next: NonNullable<PreviewFile["view"]> = {
    zoom: view.zoom ?? 100,
    scroll: [],
    ...(view.encoding ? { encoding: view.encoding } : {}),
    ...(view.pdfPrintAllowed !== undefined ? { pdfPrintAllowed: view.pdfPrintAllowed } : {}),
    ...(view.text ? { text: { folded: [], ...(view.text.language ? { language: view.text.language } : {}) } } : {}),
    ...(view.markdown ? { markdown: { ...view.markdown } } : {}),
    ...(view.excel
      ? {
          excel: {
            sheet: view.excel.sheet,
            columns: view.excel.columns,
            rows: view.excel.rows,
            widths: { ...view.excel.widths },
            ...(view.excel.filters ? { filters: view.excel.filters } : {}),
          },
        }
      : {}),
  };
  return next;
}
export function setupPrintWindow(
  local: Session,
  openPreview: (files: PreviewFile[]) => Promise<BrowserWindow>,
  getBackground?: () => string,
) {
  let quitting=false;app.on("before-quit",()=>{quitting=true;});
  let panel: BrowserWindow | undefined,
    preview: BrowserWindow | undefined,
    loading: Promise<void> | undefined;
  const watchedPreviews=new WeakSet<BrowserWindow>();
  function followPreview(win:BrowserWindow|undefined){
    preview=win;
    if(!win||watchedPreviews.has(win))return;
    watchedPreviews.add(win);
    win.on('close',event=>{if(!event.defaultPrevented&&preview===win)preview=undefined;});
    win.on('closed',()=>{if(preview===win)preview=undefined;});
  }
  const incoming: PreviewFile[] = [];
  let windowTabs: PreviewFile[] = [];
  let tabOwner: number | undefined;
  function availableFiles() {
    const owner = tabOwner;
    return owner === undefined ? [] : windowTabs.filter(file => ownsPreparedFile(owner, file.id));
  }
  let busy = false;
  ipcMain.handle("print:open-panel", async (event, files: PreviewFile[], tabs: PreviewFile[] = []) => {
    trusted(event);
    followPreview(BrowserWindow.fromWebContents(event.sender) || undefined);
    const rules = getLanguageMappings();
    const eligible = (file: PreviewFile) => Boolean(file?.id) && isPrintableFile(file, rules) &&
      !file.error && file.view?.pdfPrintAllowed !== false && ownsPreparedFile(event.sender.id, file.id);
    const sanitizeItem = (file: PreviewFile): PreviewFile => ({
      id: file.id,
      name: file.name,
      size: file.size,
      ext: file.ext,
      ...(file.source ? { source: file.source } : {}),
      ...(pickPrintView(file.view) ? { view: pickPrintView(file.view) } : {}),
      bytes: new Uint8Array(),
      error: '',
    });
    const list = Array.isArray(files) ? files.filter(eligible).map(sanitizeItem) : [];
    const extra = Array.isArray(tabs) ? tabs.filter(eligible).map(sanitizeItem) : [];
    const seen = new Set<string>();
    tabOwner = event.sender.id;
    windowTabs = [];
    for (const file of [...list, ...extra]) {
      if (seen.has(file.id)) continue;
      seen.add(file.id);
      windowTabs.push(file);
    }
    incoming.push(...list);
    if (!panel || panel.isDestroyed()) {
      busy = false;
      const area = screen.getDisplayMatching(
        preview?.getBounds() || { x: 0, y: 0, width: 1, height: 1 },
      ).workArea;
      const width = Math.min(780, area.width),
        height = Math.min(660, area.height);
      panel = new BrowserWindow({
        title: "PDF 打印设置",
        width,
        height,
        minWidth: 520,
        minHeight: 450,
        x: area.x + area.width - width,
        y: area.y,
        show: false,
        backgroundColor: getBackground?.(),
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(__dirname, "preload.cjs"),
          session: local,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      protectWindow(panel);
      const panelId=panel.webContents.id;
      panel.on("close", (e) => {
        if (busy && !quitting) {
          e.preventDefault();
          void dialog.showMessageBox(panel!, {
            message:
              "正在准备或提交打印。请先停止后续任务，等待当前任务结束后再关闭。",
            buttons: ["知道了"],
          });
        }
      });
      panel.on("closed", () => {
        releasePreparedOwner(panelId);
        panel = undefined;
        incoming.length = 0;
        windowTabs = [];
        tabOwner = undefined;
        busy = false;
      });
      retainPreparedFiles(panel.webContents.id, list);
      loading = panel
        .loadURL("preview://local/index.html?print-panel=1")
        .then(() => {}).catch(error=>{if(panel&&!panel.isDestroyed())panel.destroy();throw error;});
      panel.show();
      await loading;
    } else {
      retainPreparedFiles(panel.webContents.id,list);
      await loading;
      if (!panel || panel.isDestroyed()) return;
      panel.webContents.send("print:incoming");
      panel.show();
      panel.focus();
    }
  });
  ipcMain.handle("print:panel-files", (event, includeTabs = false, existingIds?: unknown) => {
    trusted(event);
    if (event.sender.id !== panel?.webContents.id)
      throw Error("无效打印窗口。");
    const existing = new Set<string>(
      Array.isArray(existingIds)
        ? existingIds.filter((id): id is string => typeof id === "string" && id.length > 0)
        : [],
    );
    const liveTabs = availableFiles();
    const hasMultiplePrintable = liveTabs.length > 1;
    if (includeTabs === true) {
      const toAdd = hasMultiplePrintable ? liveTabs.filter((file) => !existing.has(file.id)) : [];
      retainPreparedFiles(event.sender.id, toAdd);
      return { files: toAdd, available: 0 };
    }
    const delivered = incoming.splice(0);
    for (const file of delivered) existing.add(file.id);
    const missing = hasMultiplePrintable ? liveTabs.filter((file) => !existing.has(file.id)) : [];
    return { files: delivered, available: missing.length };
  });
  ipcMain.on("print:panel-busy", (event, value: boolean) => {
    if (event.sender.id === panel?.webContents.id) busy = value === true;
  });
  ipcMain.handle("print:preview-file", async (event, file: PreviewFile) => {
    trusted(event);
    if (event.sender.id !== panel?.webContents.id || !file?.name || !isPrintableFile(file, getLanguageMappings()))
      throw Error("无效打印预览。");
    if (preview && !preview.isDestroyed()) {
      registerFiles(preview.webContents.id, [file]);
      preview.webContents.send("print:preview-file", file);
      preview.showInactive();
    } else followPreview(await openPreview([file]));
  });
  ipcMain.handle("print:arrange", async (event): Promise<boolean> => {
    trusted(event);
    if (
      event.sender.id !== panel?.webContents.id ||
      !preview ||
      preview.isDestroyed()
    )
      return false;
    const area = screen.getDisplayMatching(panel.getBounds()).workArea;
    const targetPreview=preview,targetPanel=panel;
    async function normalize(win:BrowserWindow){
      async function transition(event:"leave-full-screen"|"unmaximize",action:()=>void){await new Promise<void>(resolve=>{const done=()=>{clearTimeout(timer);if(event==="leave-full-screen")win.removeListener("leave-full-screen",done);else win.removeListener("unmaximize",done);resolve();};const timer=setTimeout(done,600);if(event==="leave-full-screen")win.once("leave-full-screen",done);else win.once("unmaximize",done);action();});}
      if(win.isFullScreen())await transition('leave-full-screen',()=>win.setFullScreen(false));
      if(win.isMaximized())await transition('unmaximize',()=>win.unmaximize());
      if(win.isMinimized())win.restore();
    }
    await Promise.all([normalize(targetPreview),normalize(targetPanel)]);
    if(targetPreview.isDestroyed()||targetPanel.isDestroyed()||preview!==targetPreview||panel!==targetPanel)return false;
    preview=targetPreview;panel=targetPanel;
    const right = Math.max(520,Math.min(700,area.width-720));
    preview.setMinimumSize(Math.min(720,area.width-right),450);
    preview.setBounds({
      x: area.x,
      y: area.y,
      width: area.width - right,
      height: area.height,
    });
    panel.setBounds({
      x: area.x + area.width - right,
      y: area.y,
      width: right,
      height: area.height,
    });
    preview.showInactive();
    panel.show();
    return true;
  });
  return ()=>busy;
}
