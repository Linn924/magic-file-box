import { open, stat } from "node:fs/promises";
import path from "node:path";
import { previewError } from '@shared/previewError';
import { randomUUID } from "node:crypto";
import {
  type PreviewFile,
} from "@shared/contracts";
import {
  isSupportedFileName,
  resolveLanguageMapping,
  type LanguageMappingRule,
} from "@shared/languageMapping";
import { fileSourceKind } from '@shared/fileSource';
import { imageSize } from '@/modules/image/core/dimensions';

let languageMappingsProvider: () => readonly LanguageMappingRule[] = () => [];
export function setLanguageMappingsProvider(
  provider: () => readonly LanguageMappingRule[],
) {
  languageMappingsProvider = provider;
}
export function getLanguageMappings(): readonly LanguageMappingRule[] {
  return languageMappingsProvider();
}

const selectedPaths = new Map<string, string>();
const memoryFiles = new Map<string, { name: string; ext: string; bytes: Uint8Array }>();
const fileStats = new Map<string, { mtimeMs: number; size: number }>();
type ReadTask = { promise: Promise<PreviewFile>; controller: AbortController; users: Set<symbol>; done: boolean };
const reads = new Map<string, ReadTask>();
const references = new Map<string, Set<number>>();
const passwords=new Map<string,string>();
export function rememberPdfPassword(owner:number,id:string,password:string) {
  if(!references.get(id)?.has(owner)||typeof password!=='string'||password.length>2048)throw Error('文件已关闭，无法保存本次解锁状态。');
  passwords.set(id,password);
}
export function preparedPdfPassword(owner:number,id:string):string|undefined {
  return ownsPreparedFile(owner,id)?passwords.get(id):undefined;
}
function sessionFile(file:PreviewFile):PreviewFile {
  const password=passwords.get(file.id);
  return password?{...file,view:{zoom:100,scroll:[],...file.view,pdfPassword:password}}:file;
}
export function retainPreparedFiles(owner:number,files:PreviewFile[]) {
  for(const file of files) {
    if(!selectedPaths.has(file.id) && !memoryFiles.has(file.id))continue;
    let users=references.get(file.id);if(!users){users=new Set();references.set(file.id,users);}users.add(owner);
  }
}
export function releasePreparedReference(owner:number,id:string) {
  const users=references.get(id);if(!users)return;
  users.delete(owner);if(!users.size){references.delete(id);releasePreparedFile(id);}
}
export function releasePreparedOwner(owner:number) { for(const id of references.keys())releasePreparedReference(owner,id); }
export function discardUnownedFiles(files:PreviewFile[]) { for(const file of files)if(!references.has(file.id))releasePreparedFile(file.id); }
export function transferPreparedReference(source:number,target:number,id:string) {
  const users=references.get(id);if(users?.has(source))users.add(target);
}

/**
 * 打开只读句柄并检查类型、格式与按需预览路由。
 * 成功时返回句柄与大小；失败时设置 file.error 并返回 null。
 */
async function openAndValidate(
  filePath: string,
  file: PreviewFile,
): Promise<{ handle: Awaited<ReturnType<typeof open>>; size: number; mtimeMs: number } | null> {
  let handle;
  try {
    handle = await open(filePath, "r");
    const fileStat = await handle.stat();
    file.size = fileStat.size;
    if (!fileStat.isFile()) throw new Error("请选择文件，暂不支持文件夹。");
    const resolved = resolveLanguageMapping(file.name, languageMappingsProvider());
    if (resolved.kind === 'unsupported') throw new Error("暂不支持此文件格式。");
    const kind = fileSourceKind(file.ext, fileStat.size, resolved.kind === 'rule');
    file.source = kind ? { kind, size: fileStat.size } : undefined;
    if(['png','jpg','jpeg','gif','webp','bmp'].includes(file.ext)){
      const header=Buffer.alloc(Math.min(fileStat.size,1024*1024));await handle.read(header,0,header.length,0);
      const dimensions=imageSize(header);
      if(!dimensions||dimensions.width*dimensions.height>6_000_000)file.source={kind:'image',size:fileStat.size};
    }
    return { handle, size: fileStat.size, mtimeMs: fileStat.mtimeMs };
  } catch (e) {
    await handle?.close();
    file.error =
      (e as NodeJS.ErrnoException)?.code
        ? previewError(e, "文件")
        : e instanceof Error
          ? e.message
          : "无法读取文件。";
    return null;
  }
}

/** 元数据阶段：仅校验并记录路径，不读取字节。 */
export async function preparePreviewFile(filePath: string): Promise<PreviewFile> {
  const file: PreviewFile = {
    id: randomUUID(),
    name: path.basename(filePath),
    ext: path.extname(filePath).slice(1).toLowerCase(),
    size: 0,
    bytes: new Uint8Array(),
    error: "",
  };
  const result = await openAndValidate(filePath, file);
  if (result) {
    await result.handle.close();
    selectedPaths.set(file.id, filePath);
    fileStats.set(file.id, { mtimeMs: result.mtimeMs, size: result.size });
  }
  return file;
}

/** 按需加载：标签挂载时读取字节。 */
export async function loadPreparedFile(file: PreviewFile, signal?: AbortSignal, whole = false): Promise<PreviewFile> {
  signal?.throwIfAborted();
  if (file.bytes?.byteLength || file.error) return sessionFile(file);
  const mem = memoryFiles.get(file.id);
  if (mem) {
    return sessionFile({
      ...file,
      name: mem.name,
      ext: mem.ext,
      size: mem.bytes.byteLength,
      bytes: mem.bytes,
      source: undefined,
      error: '',
    });
  }
  const selected = selectedPaths.get(file.id);
  if (!selected) return { ...file, error: "文件已关闭，请重新选择。" };
  // Revalidate size and routing on retry; file-backed formats never enter the byte cache.
  const prepared = await prepareSourceMetadata(selected, file);
  signal?.throwIfAborted();
  if(selectedPaths.get(file.id)!==selected)return {...file,error:'文件已关闭，请重新选择。'};
  if ((!whole && prepared.source) || prepared.error) return sessionFile(prepared);
  let pending = reads.get(file.id);
  if (!pending) {
    const controller = new AbortController();
    pending = { controller, users: new Set(), done: false, promise: readPreviewFile(selected, controller.signal) };
    reads.set(file.id, pending);
    const task = pending;
    void task.promise.finally(() => {
      task.done = true;
      if (reads.get(file.id) === task) reads.delete(file.id);
    }).catch(() => {});
  }
  const task = pending, user = Symbol();
  task.users.add(user);
  const loaded = await new Promise<PreviewFile>((resolve, reject) => {
    const finish = () => {
      signal?.removeEventListener('abort', cancel);
      task.users.delete(user);
      if (!task.done && !task.users.size) {
        // A retry must never attach to the read that was just cancelled.
        if (reads.get(file.id) === task) reads.delete(file.id);
        task.controller.abort();
      }
    };
    const cancel = () => { finish(); reject(signal!.reason); };
    signal?.addEventListener('abort', cancel, { once: true });
    task.promise.then(value => { finish(); resolve(value); }, error => { finish(); reject(error); });
    if (signal?.aborted) cancel();
  });
  signal?.throwIfAborted();
  if (selectedPaths.get(file.id) !== selected) return { ...file, error: "文件已关闭，请重新选择。" };
  return sessionFile({ ...loaded, id: file.id, view: file.view });
}

export function createMemoryPreviewFile(
  owner: number,
  parentId: string,
  name: string,
  bytes: Uint8Array,
): PreviewFile {
  if (!ownsPreparedFile(owner, parentId)) {
    throw new Error("来源压缩包已关闭，请重新打开。");
  }
  const baseName = path.basename(String(name || "").replace(/\\/g, "/")).trim();
  if (!baseName || baseName === "." || baseName === "..") {
    throw new Error("文件名无效，无法打开。");
  }
  if (!(bytes instanceof Uint8Array)) {
    throw new Error("文件内容无效，无法打开。");
  }
  if (bytes.byteLength > 64 * 1024 * 1024) {
    throw new Error("压缩包内单个文件超过 64 MiB 内存预览预算。");
  }
  if (!isSupportedFileName(baseName, languageMappingsProvider())) {
    throw new Error("暂不支持预览该格式文件。");
  }
  const copy =
    bytes.byteOffset === 0 && bytes.buffer.byteLength === bytes.byteLength
      ? bytes
      : new Uint8Array(bytes);
  const ext = path.extname(baseName).slice(1).toLowerCase();
  const file: PreviewFile = {
    id: randomUUID(),
    name: baseName,
    ext,
    size: copy.byteLength,
    bytes: new Uint8Array(),
    error: "",
  };
  memoryFiles.set(file.id, { name: baseName, ext, bytes: copy });
  return file;
}
export function preparedMemoryBytes(owner: number, id: string): Uint8Array | undefined {
  return ownsPreparedFile(owner, id) ? memoryFiles.get(id)?.bytes : undefined;
}
export function releasePreparedFile(id: string) { selectedPaths.delete(id);memoryFiles.delete(id);fileStats.delete(id);passwords.delete(id);reads.get(id)?.controller.abort(); }
/** Caller has already checked the window's prepared reference. */
export function selectedSourcePath(id:string) { const value=selectedPaths.get(id);if(!value)throw Error('来源文件已关闭。');return value; }
async function prepareSourceMetadata(filePath:string,file:PreviewFile) {
  const metadata={...file,bytes:new Uint8Array(),error:''};
  const result=await openAndValidate(filePath,metadata);
  await result?.handle.close();
  if (result && selectedPaths.get(file.id) === filePath) {
    fileStats.set(file.id, { mtimeMs: result.mtimeMs, size: result.size });
  }
  return metadata;
}
export async function checkPreparedFileChanged(
  owner: number,
  id: string,
): Promise<{ changed: boolean; missing?: boolean; size?: number; mtimeMs?: number }> {
  if (!ownsPreparedFile(owner, id)) return { changed: false };
  const filePath = selectedPaths.get(id);
  if (!filePath) return { changed: false };
  try {
    const st = await stat(filePath);
    if (!st.isFile()) return { changed: false, missing: true };
    const prev = fileStats.get(id);
    if (!prev) {
      fileStats.set(id, { mtimeMs: st.mtimeMs, size: st.size });
      return { changed: false };
    }
    if (Math.abs(st.mtimeMs - prev.mtimeMs) > 1 || st.size !== prev.size) {
      return { changed: true, size: st.size, mtimeMs: st.mtimeMs };
    }
    return { changed: false };
  } catch {
    return { changed: false, missing: true };
  }
}
export async function refreshPreparedFile(
  owner: number,
  id: string,
  ignoreOnly = false,
): Promise<PreviewFile | null> {
  if (!ownsPreparedFile(owner, id)) return null;
  const filePath = selectedPaths.get(id);
  if (!filePath) return null;
  if (ignoreOnly) {
    try {
      const st = await stat(filePath);
      fileStats.set(id, { mtimeMs: st.mtimeMs, size: st.size });
    } catch {
      // Ignore transient stat failure when dismissing notice.
    }
    return null;
  }
  const pending = reads.get(id);
  if (pending) {
    pending.controller.abort();
    reads.delete(id);
  }
  const refreshed: PreviewFile = {
    id,
    name: path.basename(filePath),
    ext: path.extname(filePath).slice(1).toLowerCase(),
    size: 0,
    bytes: new Uint8Array(),
    error: '',
  };
  const result = await openAndValidate(filePath, refreshed);
  await result?.handle.close();
  if (result && selectedPaths.get(id) === filePath) {
    fileStats.set(id, { mtimeMs: result.mtimeMs, size: result.size });
  }
  return refreshed;
}
export function preparedFilePath(owner:number,id:string){if(!ownsPreparedFile(owner,id))throw Error('来源文件已关闭。');return selectedPaths.get(id)||'';}
export function ownsPreparedFile(owner:number,id:string){return references.get(id)?.has(owner)??false;}
export function preparedFileCount() { return selectedPaths.size + memoryFiles.size; }

/** 直接读取文件的完整字节（供打印等场景使用）。 */
export async function readPreviewFile(filePath: string, signal?:AbortSignal): Promise<PreviewFile> {
  const file: PreviewFile = {
    id: randomUUID(),
    name: path.basename(filePath),
    ext: path.extname(filePath).slice(1).toLowerCase(),
    size: 0,
    bytes: new Uint8Array(),
    error: "",
  };
  const result = await openAndValidate(filePath, file);
  if (!result) return file;
  try {
    // Full readers (legacy formats and output paths) keep an allocation budget.
    // Large preview-capable formats use file-backed readers instead.
    if (result.size > 128*1024*1024) {file.error='完整读取超出 128 MiB 缓冲区预算；此格式的完整解析或打印暂不支持该文件。';return file;}
    const buffer = await result.handle.readFile({signal});
    // Keep a whole owned backing buffer; pooled/sliced Buffers need one tight copy.
    file.bytes = buffer.byteOffset===0&&buffer.buffer.byteLength===buffer.byteLength
      ? new Uint8Array(buffer.buffer) : new Uint8Array(buffer);
    file.source = undefined;
  } catch (e) {
    file.error = previewError(e, "文件");
  } finally {
    await result.handle.close();
  }
  return file;
}

export function fileArguments(
  args: string[],
  rules: readonly LanguageMappingRule[] = languageMappingsProvider(),
): string[] {
  return args.filter(
    (arg) =>
      path.isAbsolute(arg) &&
      isSupportedFileName(path.basename(arg), rules),
  );
}
