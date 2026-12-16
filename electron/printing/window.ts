import { BrowserWindow, ipcMain, screen, dialog, app, type Session } from "electron";
import path from "node:path";
import { trusted, protectWindow } from "../security";
import { registerFiles } from "../files/transfers";
import type { PreviewFile } from "@shared/contracts";
import { ownsPreparedFile, retainPreparedFiles, releasePreparedOwner } from '../files';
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
  const printable = new Set(['pdf','png','jpg','jpeg','webp','gif','bmp','svg','docx']);
  let otherTabs: PreviewFile[] = [];
  let tabOwner: number | undefined;
  function availableFiles() {
    const owner = tabOwner;
    return owner === undefined ? [] : otherTabs.filter(file => ownsPreparedFile(owner, file.id));
  }
  let busy = false;
  ipcMain.handle("print:open-panel", async (event, files: PreviewFile[], tabs: PreviewFile[] = []) => {
    trusted(event);
    followPreview(BrowserWindow.fromWebContents(event.sender) || undefined);
    const eligible = (file: PreviewFile) => file?.id && printable.has(file.ext) && !file.source &&
      !file.error && file.view?.pdfPrintAllowed !== false && ownsPreparedFile(event.sender.id, file.id);
    const list = Array.isArray(files) ? files.filter(eligible) : [];
    tabOwner = event.sender.id;
    otherTabs = Array.isArray(tabs) ? tabs.filter(eligible).map(({id,name,size,ext}) =>
      ({id,name,size,ext,bytes:new Uint8Array(),error:''})) : [];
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
        otherTabs = [];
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
  ipcMain.handle("print:panel-files", (event, includeTabs = false) => {
    trusted(event);
    if (event.sender.id !== panel?.webContents.id)
      throw Error("无效打印窗口。");
    const available = availableFiles();
    if (includeTabs === true) {
      retainPreparedFiles(event.sender.id, available);
      otherTabs = [];
      return { files: available, available: 0 };
    }
    return { files: incoming.splice(0), available: available.length };
  });
  ipcMain.on("print:panel-busy", (event, value: boolean) => {
    if (event.sender.id === panel?.webContents.id) busy = value === true;
  });
  ipcMain.handle("print:preview-file", async (event, file: PreviewFile) => {
    trusted(event);
    if (event.sender.id !== panel?.webContents.id || !file?.ext || !printable.has(file.ext))
      throw Error("无效打印预览。");
    if (preview && !preview.isDestroyed()) {
      registerFiles(preview.webContents.id, [file]);
      preview.webContents.send("print:preview-file", file);
      preview.showInactive();
    } else followPreview(await openPreview([file]));
  });
  ipcMain.handle("print:arrange", async (event) => {
    trusted(event);
    if (
      event.sender.id !== panel?.webContents.id ||
      !preview ||
      preview.isDestroyed()
    )
      return;
    const area = screen.getDisplayMatching(panel.getBounds()).workArea;
    const targetPreview=preview,targetPanel=panel;
    async function normalize(win:BrowserWindow){
      async function transition(event:"leave-full-screen"|"unmaximize",action:()=>void){await new Promise<void>(resolve=>{const done=()=>{clearTimeout(timer);if(event==="leave-full-screen")win.removeListener("leave-full-screen",done);else win.removeListener("unmaximize",done);resolve();};const timer=setTimeout(done,600);if(event==="leave-full-screen")win.once("leave-full-screen",done);else win.once("unmaximize",done);action();});}
      if(win.isFullScreen())await transition('leave-full-screen',()=>win.setFullScreen(false));
      if(win.isMaximized())await transition('unmaximize',()=>win.unmaximize());
      if(win.isMinimized())win.restore();
    }
    await Promise.all([normalize(targetPreview),normalize(targetPanel)]);
    if(targetPreview.isDestroyed()||targetPanel.isDestroyed()||preview!==targetPreview||panel!==targetPanel)return;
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
  });
  return ()=>busy;
}
