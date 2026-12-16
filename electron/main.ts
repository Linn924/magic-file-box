import {setupModifiedFiles,hasModified,confirmModified,forgetModified} from './files/modifiedFiles';
import {setupPreviewTasks,previewTaskStats} from './files/previewTasks';
import {setupFileSources,fileSourceRouter,sourceStats} from './files/sources';
import {setupExcelCopy} from './files/excelCopy';
import {setupMarkdownLinks} from './files/markdownLinks';
import {setupPrintWindow} from "./printing/window";
import { setupPdfExport } from './files/pdfExport';
import { setupPrinting,hasActivePrintJobs } from "./printing";
import { setupPdfResources,pdfResourceStats } from './files/pdfResources';
import { setupFullscreen, trackFullscreen } from "./windows/fullscreen";
import { registerFiles, releaseWindow, setupTransfers,hasPendingTransfers } from "./files/transfers";
import {setupUpdates} from './updates';
import type {UpdateController} from './updates/controller';
import {hasActiveOutputs} from './files/activeOutputs';
import {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  protocol,
  Tray,
  nativeImage,
  nativeTheme,
  type Session,
} from "electron";
import path from "node:path";
import {DISPLAY_NAME} from '@shared/branding';
import {windowTheme} from '@shared/windowTheme';
import {applicationProfile} from './settings/profile';
import {createHomeOnOpen} from './windows/homeOnOpen';
import {setupExclusive} from './exclusive';
import { SettingsStore } from "./settings";
import { preparePreviewFile, fileArguments, preparedFileCount,rememberPdfPassword,ownsPreparedFile,discardUnownedFiles } from "./files";
import { createLocalSession, protectWindow, trusted,setupExternalLinks } from "./security";
import {
  extensions,
  type PreviewFile,
  type Settings,
} from "@shared/contracts";

// Honor an explicit profile location (also used by packaged integration tests).
export function previewResourceStats(){return {paths:preparedFileCount(),pdfWindows:pdfResourceStats().clients,...previewTaskStats(),...sourceStats()};}
const profile = app.commandLine.getSwitchValue("user-data-dir");
if (profile && path.isAbsolute(profile)) app.setPath("userData", profile);
else if (app.getPath('userData') === path.join(app.getPath('appData'), app.getName())) {
  // Retain existing preferences when the product's display name changes.
  app.setPath('userData', applicationProfile(app.getPath('appData')));
}
protocol.registerSchemesAsPrivileged([
  {
    scheme: "preview",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);
for (const flag of [
  "disable-http-cache",
  "disable-gpu-shader-disk-cache",
  "disable-background-networking",
  "disable-breakpad",
])
  app.commandLine.appendSwitch(flag);
export const payloads = new Map<number, PreviewFile[]>();
const pendingPayloads = new Map<number, Promise<void>>();
let local: Session;
export let settings: SettingsStore;
let tray: Tray | undefined;
let home: BrowserWindow | undefined;
let homeCreating: Promise<BrowserWindow> | undefined;
let markServicesReady: (() => void) | undefined;
const servicesReady = new Promise<void>((resolve) => { markServicesReady = resolve; });
let quitting = false;
let closePrompt = false;
let openQueue: Promise<unknown> = Promise.resolve();
let opening=0;
export let updates:UpdateController;
const icon = path.join(__dirname, "../assets/logo.png");
const forceClose = new Set<number>();
const homeOnOpen = createHomeOnOpen({
  home: () => home,
  settings: () => settings.get(),
  save: (value) => updateSettings(value),
  hide: (win) => hideToTray(win),
  hasTray: () => Boolean(tray),
  ensureTray: () => ensureTray(),
  ensureHome: async () => (quitting ? undefined : ensureHome(true)),
  quitting: () => quitting,
});

function broadcast(value: Settings) {
  for (const win of BrowserWindow.getAllWindows())
    win.webContents.send("settings:changed", value);
}
export function updateSettings(value: Partial<Settings>) {
  const next = settings.update(value);
  nativeTheme.themeSource = next.theme;
  syncWindowBackgrounds();
  broadcast(next);
  return next;
}
function syncWindowBackgrounds(){
  const theme=windowTheme(settings.get().theme,nativeTheme.shouldUseDarkColors);
  for(const win of BrowserWindow.getAllWindows()){
    if(!win.isDestroyed())win.setBackgroundColor(theme.background);
  }
}
async function showWindows() {
  if (quitting) return;
  const createdHome = !home || home.isDestroyed() ? await ensureHome(false) : undefined;
  if (quitting) return;
  const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
  for (const win of windows) {
    if (win.isMinimized()) win.restore();
    win.show();
  }
  const target = createdHome && !createdHome.isDestroyed()
    ? createdHome
    : home && !home.isDestroyed()
      ? home
      : windows.at(-1);
  target?.focus();
}
function ensureTray() {
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(icon));
  tray.setToolTip(DISPLAY_NAME);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "显示窗口", click: () => { void showWindows(); } },
      { label: "设置", click: () => { void openTraySettings(); } },
      {
        label: "退出软件",
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on("double-click", () => { void showWindows(); });
  tray.on("click", () => { void showWindows(); });
}
function hideToTray(win: BrowserWindow) {
  ensureTray();
  if (!win.isDestroyed()) win.hide();
}
async function openTraySettings(){
  const win = await ensureHome(false);
  if(win.isDestroyed()||quitting)return;
  if(win.isMinimized())win.restore();
  win.show();win.focus();
  win.webContents.send('settings:open');
}
async function requestClose(win: BrowserWindow) {
  if (closePrompt) return;
  closePrompt = true;
  try {
    let action = settings.get().closeAction;
    if (action === "ask") {
      const result = await dialog.showMessageBox(win, {
        type: "question",
        title: "关闭魔法文件匣",
        message: "这次想怎样关闭？",
        detail: "退出会关闭所有预览。隐藏后可点击右下角托盘图标继续查看。",
        buttons: ["退出软件", "隐藏到托盘", "取消"],
        defaultId: 1,
        cancelId: 2,
        checkboxLabel: "记住我的选择，以后可在设置中修改",
        checkboxChecked: true,
      });
      if(win.isDestroyed())return;
      if (result.response === 2) return;
      action = result.response === 0 ? "quit" : "tray";
      if (result.checkboxChecked) updateSettings({ closeAction: action });
    }
    if (action === "quit") {
      quitting = true;
      app.quit();
    } else hideToTray(win);
  } finally {
    closePrompt = false;
  }
}
function createWindow(preview: boolean, inactive = false) {
  const theme=windowTheme(settings.get().theme,nativeTheme.shouldUseDarkColors);
  const win = new BrowserWindow({
    width: preview ? 1200 : 960,
    height: preview ? 850 : 700,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: DISPLAY_NAME,
    icon,
    backgroundColor: theme.background,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      session: local,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  const id = win.webContents.id;
  protectWindow(win);
  if (preview) trackFullscreen(win);
  win.on("close", (event) => {
    if(preview&&!quitting&&!forceClose.has(win.id)&&hasModified(id)){
      if(!confirmModified(win,id)){event.preventDefault();return;}
      forgetModified(id);
    }
    if (!preview && !quitting && !forceClose.has(win.id)) {
      event.preventDefault();
      void requestClose(win);
    }
  });
  win.on("closed", () => {
    if (home === win) home = undefined;
    pendingPayloads.delete(id);
    payloads.delete(id);
    releaseWindow(id);
    forceClose.delete(win.id);
  });
  if (preview && settings.get().maximizePreview) win.maximize();
  if (inactive) win.showInactive();
  else win.show();
  return win;
}
function ensureHome(inactive = false): Promise<BrowserWindow> {
  if (home && !home.isDestroyed()) return Promise.resolve(home);
  if (homeCreating) return homeCreating;
  const target = createWindow(false, inactive);
  home = target;
  homeCreating = (async () => {
    try {
      await target.loadURL("preview://local/index.html");
    } catch (err) {
      if (!quitting && !target.isDestroyed()) throw err;
    } finally {
      homeCreating = undefined;
    }
    return target;
  })();
  return homeCreating;
}
export async function openPaths(paths: string[], mode?: "tabs" | "windows",view?:PreviewFile['view']) {
  if (!paths.length) return [];
  opening++;try{
  if (!mode) {
    const preference = settings.get().multiFileMode;
    if (paths.length > 1 && preference === "ask") {
      const result = await dialog.showMessageBox({
        type: "question",
        title: "打开多个文件",
        message: "这些文件想怎样查看？",
        detail:
          "标签页：放在一个窗口里切换。独立窗口：每个文件各开一个窗口。以后可在设置中修改。",
        buttons: ["一个窗口，标签切换", "每个文件一个窗口", "取消"],
        defaultId: 0,
        cancelId: 2,
      });
      if (result.response === 2) return [];
      mode = result.response === 0 ? "tabs" : "windows";
      updateSettings({ multiFileMode: mode });
    } else mode = preference === "tabs" ? "tabs" : "windows";
  }
  const groups = mode === "tabs" ? [paths] : paths.map((p) => [p]);
  const created: BrowserWindow[] = [];
  let hasOpenableFiles = false;
  for (const group of groups) {
    const win = createWindow(true);
    const id = win.webContents.id;
    const files: PreviewFile[] = [];
    const prepared = (async () => {
      for (const name of group) {
        if (win.isDestroyed()) break;
        const file = await preparePreviewFile(name);
        if (view) file.view = view;
        files.push(file);
      }
      if (win.isDestroyed()) {
        discardUnownedFiles(files);
        return;
      }
      registerFiles(id, files);
      payloads.set(id, files);
    })();
    pendingPayloads.set(id, prepared);
    try {
      await Promise.all([win.loadURL("preview://local/index.html?preview=1"), prepared]);
    } catch (error) {
      discardUnownedFiles(files);
      if (!win.isDestroyed()) {
        win.destroy();
        throw error;
      }
    }
    if (win.isDestroyed()) continue;
    created.push(win);
    if (files.some((file) => !file.error)) hasOpenableFiles = true;
  }
  if (hasOpenableFiles && created.some((win) => !win.isDestroyed())) await homeOnOpen();
  return created;
  }finally{opening--;}
}
export const openPath = (file: string) =>
  openPaths([file], "windows").then((w) => w[0]);
function enqueue(paths: string[]) {
  opening++;
  const task = openQueue.then(() => openPaths(paths));
  openQueue = task.catch(() => {}).finally(()=>{opening--;});
  return task;
}
export function closePreview(win: BrowserWindow) {
  forceClose.add(win.id);
  win.close();
}

const owner = app.requestSingleInstanceLock();
if (!owner) app.quit();
app.on("second-instance", (_event, args) => {
  const files = fileArguments(args);
  if (files.length) {
    void servicesReady
      .then(() => enqueue(files))
      .catch((e) => dialog.showErrorBox("无法打开", String(e)));
  } else {
    void ready.then(() => showWindows());
  }
});
app.on("open-file", (event, file) => {
  event.preventDefault();
  void servicesReady
    .then(() => enqueue([file]))
    .catch((e) => dialog.showErrorBox("无法打开", String(e)));
});
export const ready = owner
  ? app.whenReady().then(async () => {
      settings = new SettingsStore(
        path.join(app.getPath("userData"), "preferences.json"),
      );
      // 原生窗口边框、标题栏和首帧背景先按已保存的软件配色设置，避免跟随系统主题闪烁。
      nativeTheme.themeSource = settings.get().theme;
      ipcMain.on('window:theme',event=>{
        try{
          trusted(event as Electron.IpcMainInvokeEvent);
          event.returnValue=windowTheme(settings.get().theme,nativeTheme.shouldUseDarkColors).name;
        }catch{event.returnValue='light';}
      });
      setupExclusive();
      ipcMain.handle("settings:get", (event) => {
        trusted(event);
        return settings.get();
      });
      ipcMain.handle("settings:set", (event, value: Partial<Settings>) => {
        trusted(event);
        return updateSettings(value && typeof value === "object" ? value : {});
      });
      nativeTheme.on('updated',syncWindowBackgrounds);
      Menu.setApplicationMenu(null);
      setupTransfers();
      setupModifiedFiles();setupExcelCopy();
      setupExternalLinks();
      setupMarkdownLinks(async(target,anchor,sender,id)=>{
        let mode=settings.get().multiFileMode;
        if(mode==='ask'){const result=await dialog.showMessageBox(BrowserWindow.fromWebContents(sender)!,{type:'question',title:'打开链接文件',message:'在哪里打开此文件？',buttons:['当前窗口，新增标签','新窗口','取消'],defaultId:0,cancelId:2});if(result.response===2)return;mode=result.response===0?'tabs':'windows';updateSettings({multiFileMode:mode});}
        if(sender.isDestroyed()||!ownsPreparedFile(sender.id,id))return;
        const view=anchor?{zoom:100,scroll:[],markdownAnchor:anchor}:undefined;
        if(mode==='windows'){await openPaths([target],'windows',view);return;}
        const file=await preparePreviewFile(target);if(sender.isDestroyed()||!ownsPreparedFile(sender.id,id)){discardUnownedFiles([file]);return;}if(view)file.view=view;registerFiles(sender.id,[file]);if(!sender.isDestroyed()){sender.send('preview:incoming',file);if(!file.error)await homeOnOpen();}
      });
      setupFullscreen();
      local = await createLocalSession(path.resolve(__dirname, "../dist"),fileSourceRouter);
      let printBusy:()=>boolean=()=>false;
      updates=setupUpdates(()=>settings.get().checkUpdatesOnStart,()=>opening>0||hasActiveOutputs()||hasActivePrintJobs()||printBusy()||hasPendingTransfers());
      // 先注册轻量 IPC 服务，确保直开文件时无需等待主页即可创建预览窗口。
      setupPrinting(local);
      setupPdfExport();
      setupPdfResources();
      printBusy=setupPrintWindow(local, async (files) => {
        const win = createWindow(true);
        registerFiles(win.webContents.id, files);
        payloads.set(win.webContents.id, files);
        try { await win.loadURL("preview://local/index.html?preview=1"); }
        catch(error) { if(!win.isDestroyed())win.destroy();throw error; }
        return win;
      }, () => windowTheme(settings.get().theme, nativeTheme.shouldUseDarkColors).background);
      ipcMain.handle("preview:select", async (event) => {
        trusted(event);
        const win = BrowserWindow.fromWebContents(event.sender);
        const options: Electron.OpenDialogOptions = {
          title: "选择文件",
          properties: ["openFile", "multiSelections"],
          filters: [
            { name: "支持的文件", extensions },
            { name: "所有文件", extensions: ["*"] },
          ],
        };
        const result = await (win
          ? dialog.showOpenDialog(win, options)
          : dialog.showOpenDialog(options));
        if (!result.canceled) await enqueue(result.filePaths);
      });
      ipcMain.handle("preview:add", async (event) => {
        trusted(event);
        const win = BrowserWindow.fromWebContents(event.sender);
        if (!win || !event.sender.getURL().includes("?preview=1"))
          throw Error("请在预览窗口中添加文件。");
        const result = await dialog.showOpenDialog(win, {
          title: "打开文件",
          properties: ["openFile", "multiSelections"],
          filters: [
            { name: "支持的文件", extensions },
            { name: "所有文件", extensions: ["*"] },
          ],
        });
        if (result.canceled || !result.filePaths.length) return [];
        const files: PreviewFile[] = [];
        for (const name of result.filePaths)
          files.push(await preparePreviewFile(name));
        registerFiles(event.sender.id, files);
        if (files.some((file) => !file.error)) await homeOnOpen();
        return files;
      });
      ipcMain.handle("preview:drop", async (event, paths: unknown) => {
        trusted(event);
        if (
          !Array.isArray(paths) ||
          paths.some((p) => typeof p !== "string" || !path.isAbsolute(p))
        )
          throw new Error("请选择有效的本机文件。");
        if (!paths.length) return [];
        if (event.sender.getURL().includes("?preview=1")) {
          opening++;
          try {
            const files: PreviewFile[] = [];
            for (const name of paths) {
              if (event.sender.isDestroyed()) break;
              files.push(await preparePreviewFile(name));
            }
            if (event.sender.isDestroyed()) {
              discardUnownedFiles(files);
              return [];
            }
            registerFiles(event.sender.id, files);
            if (files.some((file) => !file.error)) await homeOnOpen();
            return files;
          } finally {
            opening--;
          }
        }
        await enqueue(paths);
        return [];
      });
      ipcMain.handle("preview:consume", async (event) => {
        trusted(event);
        const id = event.sender.id;
        await pendingPayloads.get(id);
        if (event.sender.isDestroyed()) return [];
        pendingPayloads.delete(id);
        const value = payloads.get(id) || [];
        registerFiles(event.sender.id, value);
        payloads.delete(event.sender.id);
        return value;
      });
      setupPreviewTasks();
      setupFileSources();
      ipcMain.handle('pdf:password',(event,id:string,password:string)=>{trusted(event);rememberPdfPassword(event.sender.id,id,password);});
      ipcMain.on("preview:close", (event) => {
        const win = BrowserWindow.fromWebContents(event.sender);
        if (win) win.close();
      });
      const args = fileArguments(process.argv.slice(app.isPackaged ? 1 : 2));
      if (!args.length) {
        markServicesReady?.();
        return await ensureHome(false);
      }
      const openTask = enqueue(args);
      markServicesReady?.();
      let opened: BrowserWindow[] = [];
      try {
        opened = await openTask;
      } catch (e) {
        dialog.showErrorBox("无法打开", String(e));
      }
      if (quitting) return undefined;
      const hasLivePreview = opened.some((win) => !win.isDestroyed());
      if ((!home || home.isDestroyed()) && !tray) {
        if (!hasLivePreview) {
          return await ensureHome(false);
        }
        void ensureHome(true).catch((e) => {
          if (!quitting) dialog.showErrorBox("主页加载失败", String(e));
        });
      }
      return home && !home.isDestroyed() ? home : undefined;
    })
  : Promise.resolve(undefined);
app.on("before-quit", (event) => {
  if(hasModified()){
    const win=BrowserWindow.getAllWindows().find(w=>!w.isDestroyed());
    if(win&&!confirmModified(win)){event.preventDefault();quitting=false;return;}
    for(const window of BrowserWindow.getAllWindows())forgetModified(window.webContents.id);
  }
  quitting = true;
});
app.on("window-all-closed", () => {
  if (!tray) app.quit();
});
app.on("will-quit", () => {
  nativeTheme.removeListener('updated',syncWindowBackgrounds);
  tray?.destroy();
  payloads.clear();
  pendingPayloads.clear();
});
