import { BrowserWindow, ipcMain, dialog, shell, type Session } from "electron";
import { open } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from 'node:crypto';
import { trusted, protectWindow } from "../security";
import {
  getLanguageMappings,
  preparePreviewFile,
  loadPreparedFile,
  retainPreparedFiles,
  discardUnownedFiles,
  preparedFilePath,
  preparedMemoryBytes,
  preparedPdfPassword,
} from "../files";
import {
  PRINTABLE_EXCEL_EXTS,
  PRINTABLE_IMAGE_EXTS,
  PRINTABLE_TIFF_EXTS,
  PRINTABLE_TEXT_EXTS,
  isPrintableFile,
  validatePrintOptions,
  isVirtualPrinterName,
  type PdfPrintJob,
  type PrintSubmitResult,
} from "@shared/printing";
import { getPrinterCapabilities } from "./capabilities";
import { setupNativeWinPrintIpc, submitNativeWinPrint } from "./nativeWinPrint";
interface ActiveJob {
  owner: number;
  job?: PdfPrintJob;
  fileName: string;
  abortController: AbortController;
  resolve: (result:PrintSubmitResult) => void;
  reject: (e: Error) => void;
  window: BrowserWindow;
  timer: ReturnType<typeof setTimeout>;
  submitting?: boolean;
  token: string;
  consumed?: boolean;
}
const jobs = new Map<number, ActiveJob>();
let activeDirectJobs = 0;
export function hasActivePrintJobs(){return jobs.size>0||activeDirectJobs>0;}
let queue = Promise.resolve();
let worker: BrowserWindow | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
export function setupPrinting(local: Session) {
  setupNativeWinPrintIpc();
  // This snapshot is for capability requests only. Submission always re-enumerates.
  const knownPrinters = new WeakMap<Electron.WebContents, {until:number; names:Set<string>}>();
  async function enumerate(sender:Electron.WebContents) {
    const list = await sender.getPrintersAsync();
    knownPrinters.set(sender,{until:performance.now()+5000,names:new Set(list.map(p=>p.name))});
    return list;
  }
  ipcMain.handle("print:capabilities", async (event, deviceName: unknown, refresh?: unknown) => {
    trusted(event);
    if (typeof deviceName !== "string" || !deviceName.trim() || deviceName.length > 260) {
      throw Error("打印机名称无效。");
    }
    const snapshot = knownPrinters.get(event.sender);
    const known = snapshot && snapshot.until > performance.now() && snapshot.names.has(deviceName);
    if ((!known || refresh === true) && !(await enumerate(event.sender)).some(p=>p.name===deviceName)) throw Error("打印机不可用，请重新选择。");
    return await getPrinterCapabilities(deviceName, refresh === true);
  });
  ipcMain.handle("print:drop",async(event,paths:unknown)=>{trusted(event);if(!Array.isArray(paths)||paths.some(p=>typeof p!=="string"||!path.isAbsolute(p)))throw Error("请只拖入本机文件。");
    const rules = getLanguageMappings();
    if(paths.some(filePath=>!isPrintableFile({name:path.basename(filePath),ext:path.extname(filePath).slice(1).toLowerCase()},rules)))throw Error('当前文件格式暂不支持打印。');
    const files=[];for(const name of paths)files.push(await preparePreviewFile(name));
    if(event.sender.isDestroyed()){discardUnownedFiles(files);throw Error('打印窗口已关闭。');}
    retainPreparedFiles(event.sender.id,files);return files;});
  ipcMain.handle("print:printers", async (event) => {
    trusted(event);
    const list = await enumerate(event.sender);
    return list.map((p) => ({
      name: p.name,
      displayName: p.displayName || p.name,
      isDefault: Boolean((p as { isDefault?: boolean }).isDefault),
      status: (p as { status?: string | number }).status
        ? String((p as { status?: string | number }).status)
        : undefined,
      description: (p as { description?: string }).description || undefined,
    }));
  });
  // Open OS printer settings / queue. Never submits a job from this handler.
  ipcMain.handle("print:open-queue", async (event) => {
    trusted(event);
    try {
      await shell.openExternal("ms-settings:printers");
      return "已打开系统打印机设置；打印队列请在对应打印机图标中查看。";
    } catch (e) {
      throw Error(
        "无法打开系统打印机设置：" +
          (e instanceof Error ? e.message : String(e)),
      );
    }
  });
  ipcMain.handle("print:select", async (event) => {
    trusted(event);
    const result = await dialog.showOpenDialog(
      BrowserWindow.fromWebContents(event.sender)!,
      {
        title: "选择要打印的文件",
        properties: ["openFile", "multiSelections"],
        filters: [
          {
            name: "可打印",
            extensions: [
              "pdf",
              "ofd",
              "docx",
              ...PRINTABLE_IMAGE_EXTS,
              ...PRINTABLE_TIFF_EXTS,
              ...PRINTABLE_EXCEL_EXTS,
              ...PRINTABLE_TEXT_EXTS,
            ],
          },
          { name: "PDF 与 OFD", extensions: ["pdf", "ofd"] },
          { name: "Word", extensions: ["docx"] },
          { name: "表格", extensions: [...PRINTABLE_EXCEL_EXTS] },
          { name: "Markdown 与文本", extensions: ["md", "txt", "log", "json"] },
          { name: "图片", extensions: [...PRINTABLE_IMAGE_EXTS, ...PRINTABLE_TIFF_EXTS] },
          { name: "全部文件", extensions: ["*"] },
        ],
      },
    );
    if (result.canceled) return [];
    const files=[];
    for(const path of result.filePaths)files.push(await preparePreviewFile(path));
    if(event.sender.isDestroyed()){discardUnownedFiles(files);return [];}
    retainPreparedFiles(event.sender.id,files);
    return files;
  });
  ipcMain.handle("print:submit", async (event, value: PdfPrintJob) => {
    trusted(event);
    const options = validatePrintOptions(value?.options);
    const owner = event.sender;
    const run = queue.then(async () => {
    if(owner.isDestroyed())throw Error('预览窗口已关闭。');
    if (
      value?.file?.ext === "pdf" &&
      process.platform === "win32" &&
      options.useSystemDialog !== true
    ) {
      const sourcePdfPath = preparedFilePath(owner.id, value.file.id);
      const sourcePdfBytes = sourcePdfPath ? undefined : preparedMemoryBytes(owner.id, value.file.id);
      if (sourcePdfPath) {
        const handle = await open(sourcePdfPath, "r");
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.size <= 0) {
            throw Error("只支持有效的 PDF 文件。");
          }
          if (stat.size > 2 * 1024 * 1024 * 1024) {
            throw Error("PDF 文件超过 2 GiB 原生打印支持上限。");
          }
          const header = Buffer.alloc(Math.min(stat.size, 1024));
          const { bytesRead } = await handle.read(header, 0, header.length, 0);
          if (header.subarray(0, bytesRead).toString("latin1").indexOf("%PDF-") < 0) {
            throw Error("只支持有效的 PDF 文件。");
          }
        } finally {
          await handle.close();
        }
      } else if (sourcePdfBytes) {
        if (
          sourcePdfBytes.byteLength <= 0 ||
          new TextDecoder().decode(sourcePdfBytes.subarray(0, 1024)).indexOf("%PDF-") < 0
        ) {
          throw Error("只支持有效的 PDF 文件。");
        }
      } else {
        throw Error("来源文件已关闭。");
      }
      const printers = await event.sender.getPrintersAsync();
      if (!printers.some((p) => p.name === options.deviceName))
        throw Error("打印机不可用，请重新选择。");
      const abortController = new AbortController();
      const abort = () => abortController.abort();
      owner.once("destroyed", abort);
      activeDirectJobs++;
      try {
        const capabilities = await getPrinterCapabilities(options.deviceName, !isVirtualPrinterName(options.deviceName));
        if (abortController.signal.aborted) return { status: "cancelled" };
        return await submitNativeWinPrint({
          options,
          documentName: value.file.name,
          capabilities,
          signal: abortController.signal,
          ...(sourcePdfPath ? { sourcePdfPath } : { sourcePdfBytes }),
          password: preparedPdfPassword(owner.id, value.file.id) || value.file.view?.pdfPassword,
        });
      } catch (err) {
        if (abortController.signal.aborted) return { status: "cancelled" };
        const message = err instanceof Error ? err.message : String(err);
        if (/纸盒|纸张|不一致|失效|没有检测到|Windows 原生打印/.test(message)) {
          return { status: "failed", reason: message };
        }
        throw err instanceof Error ? err : Error(message);
      } finally {
        activeDirectJobs--;
        owner.removeListener("destroyed", abort);
      }
    }
    const file = value?.file && await loadPreparedFile(value.file,undefined,true);
    if (file?.ext === "pdf" && options.useSystemDialog === true && file.error?.includes("128 MiB")) {
      throw Error("文件超过系统打印对话框 128 MiB 缓冲上限，请取消勾选「使用系统打印对话框」改用原生矢量打印。");
    }
    if (
      !file ||
      !isPrintableFile(file, getLanguageMappings()) ||
      !(file.bytes instanceof Uint8Array) ||
      file.bytes.length > 100 * 1024 * 1024
    )
      throw Error("只支持有效的可打印文件（PDF、DOCX、图片、表格、Markdown 或文本）。");
    if (file.ext === "pdf" && new TextDecoder().decode(file.bytes.slice(0, 1024)).indexOf("%PDF-") < 0)
      throw Error("只支持有效的 PDF 文件。");
    const printers = await event.sender.getPrintersAsync();
    if (!printers.some((p) => p.name === options.deviceName))
      throw Error("打印机不可用，请重新选择。");
    return new Promise<PrintSubmitResult>((resolve, reject) => {
          if (owner.isDestroyed()) {
            reject(Error("预览窗口已关闭。"));
            return;
          }
          clearTimeout(idleTimer);
          const win = worker && !worker.isDestroyed() ? worker : new BrowserWindow({
            show: false,
            width: 1000,
            height: 800,
            webPreferences: {
              preload: path.join(__dirname, "preload.cjs"),
              session: local,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              backgroundThrottling: false,
            },
          });
          if (win !== worker) {
            worker = win;
            protectWindow(win);
            const workerId = win.webContents.id;
            win.on("closed", () => {
              if (worker === win) worker = undefined;
              if (jobs.has(workerId)) finish(workerId, Error("打印窗口已关闭。"));
            });
          }
          const id = win.webContents.id;
          const token=randomUUID();
          const abort = () =>
            finish(id, Error("预览窗口已关闭，停止准备打印。"),token);
          owner.once("destroyed", abort);
          const timer = setTimeout(
            () => finish(id, Error("打印准备超时，请减少页数后重试。"),token),
            180000,
          );
          preparedOptions.set(id, options);
          jobs.set(id, {
            owner: owner.id,
            token,
            fileName: file.name,
            abortController: new AbortController(),
            job: { file, options, token },
            window: win,
            timer,
            resolve: (result) => {
              owner.removeListener("destroyed", abort);
              resolve(result);
            },
            reject: (e) => {
              owner.removeListener("destroyed", abort);
              reject(e);
            },
          });
          void win
            .loadURL("preview://local/index.html?print=1")
            .catch((e) => finish(id, e,token));
        });
    });
    queue = run.then(()=>{},()=>{});
    return await run;
  });
  ipcMain.handle("print:consume", (event) => {
    trusted(event);
    const entry = jobs.get(event.sender.id);
    if (!entry?.job) throw Error("打印任务已释放。");
    const job = entry.job;
    entry.consumed=true;
    entry.job = undefined;
    return job;
  });
  ipcMain.handle("print:ready", async (event, error?: string,token?:string) => {
    trusted(event);
    const entry = jobs.get(event.sender.id);
    if (!entry) return;
    if(!entry.consumed||token!==entry.token)return;
    if (entry.submitting) return;
    if (error) {
      finish(event.sender.id, Error(error),token);
      return;
    }
    // Options are retained separately in the print window's prepared payload.
    const options = preparedOptions.get(event.sender.id);
    if (!options) {
      finish(event.sender.id, Error("打印设置已释放。"),token);
      return;
    }
    entry.submitting = true;
    if (options.useSystemDialog === true || process.platform !== "win32") {
      event.sender.print(
        {
          silent: !options.useSystemDialog,
          deviceName: options.deviceName,
          copies: options.copies,
          pageSize: options.paper,
          landscape: options.landscape,
          color: options.color,
          duplexMode: options.duplex,
          printBackground: true,
          margins: { marginType: "none" },
        },
        (success, reason) => {
          if (jobs.get(event.sender.id) !== entry) return;
          const cancelled=/^(cancelled|canceled|print job cancel(?:led|ed))$/i.test(String(reason||'').trim());
          const result:PrintSubmitResult=success?{status:'submitted'}:cancelled?{status:'cancelled'}:{status:'failed',reason:String(reason||'未知驱动错误')};
          finish(event.sender.id,success?undefined:Error(reason||'打印提交未完成'),token,result);
        },
      );
      return;
    }
    void (async () => {
      try {
        const capabilities = await getPrinterCapabilities(options.deviceName, !isVirtualPrinterName(options.deviceName));
        if (entry.abortController.signal.aborted) return;
        const result = await submitNativeWinPrint({
          webContents: event.sender,
          options,
          documentName: entry.fileName,
          capabilities,
          signal: entry.abortController.signal,
        });
        if (jobs.get(event.sender.id) !== entry) return;
        finish(
          event.sender.id,
          result.status === "submitted"
            ? undefined
            : Error(result.reason || "打印提交未完成"),
          token,
          result,
        );
      } catch (err) {
        if (jobs.get(event.sender.id) !== entry) return;
        const message = err instanceof Error ? err.message : String(err);
        const rejectDirect = !/纸盒|纸张|不一致|失效|没有检测到|打印窗口已关闭/.test(message);
        finish(
          event.sender.id,
          err instanceof Error ? err : Error(message),
          token,
          rejectDirect ? undefined : { status: "failed", reason: message },
        );
      }
    })();
  });
}
import type { PdfPrintOptions } from "@shared/printing";
const preparedOptions = new Map<number, PdfPrintOptions>();
function finish(id: number, error?: Error,token?:string,result?:PrintSubmitResult) {
  const entry = jobs.get(id);
  if (!entry) return;
  if(token&&entry.token!==token)return;
  jobs.delete(id);
  preparedOptions.delete(id);
  clearTimeout(entry.timer);
  if (error) {
    entry.abortController.abort();
    if (worker === entry.window) worker = undefined;
    if (!entry.window.isDestroyed()) entry.window.destroy();
  } else {
    // Reload the same hidden window for the next file; release it after batch idle.
    idleTimer = setTimeout(() => {
      if (worker === entry.window && !jobs.has(id)) {
        worker = undefined;
        if (!entry.window.isDestroyed()) entry.window.destroy();
      }
    }, 1500);
  }
  result ? entry.resolve(result) : error ? entry.reject(error) : entry.resolve({status:'submitted'});
}
