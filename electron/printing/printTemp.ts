import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

export const MAX_JOB_BYTES = 256 * 1024 * 1024;
const metadataReserve = 2 * 1024 * 1024;

export function chargePage(used: number, bytes: number) {
  if (bytes > 32 * 1024 * 1024 || used + bytes > MAX_JOB_BYTES - metadataReserve)
    throw Error("打印临时图像超出容量限制，请减少页数后分批打印。");
  return used + bytes;
}

export function chargePdfBytes(bytes: number) {
  if (bytes < 1 || bytes > MAX_JOB_BYTES - metadataReserve)
    throw Error("待打印 PDF 超出临时容量限制，请减少页数后分批打印。");
  return bytes;
}

export function writeJobMetadata(dir: string, payload: unknown) {
  const bytes = Buffer.from(JSON.stringify(payload), "utf8");
  if (bytes.length > metadataReserve) throw Error("打印任务信息超出容量限制。");
  const file = path.join(dir, "job.json");
  writeFileSync(file, bytes, {flag:"wx",mode:0o600});
  return file;
}

// One root per single-instance profile. Only remove files created by this protocol.
export class PrintTemp {
  private pending = new Set<string>();
  constructor(private readonly root: string) {}
  private validRoot() {
    const stat = lstatSync(this.root);
    return stat.isDirectory() && !stat.isSymbolicLink();
  }
  create() {
    this.retry();
    if (this.pending.size) throw Error("上次打印临时文件仍被占用，请稍后重试。");
    mkdirSync(this.root, {recursive:true,mode:0o700});
    if (!this.validRoot()) throw Error("打印临时目录无效。");
    return mkdtempSync(path.join(this.root,"job-"));
  }
  recover() {
    try {
      if (!this.validRoot()) return;
      for (const entry of readdirSync(this.root,{withFileTypes:true})) {
        if (entry.isDirectory() && /^job-[a-zA-Z0-9]{6}$/.test(entry.name))
          this.remove(path.join(this.root,entry.name));
      }
    } catch { /* No directory yet or unavailable. */ }
  }
  retry() {
    for (const dir of [...this.pending]) this.remove(dir);
  }
  remove(dir: string) {
    if (path.dirname(dir)!==this.root || !/^job-[a-zA-Z0-9]{6}$/.test(path.basename(dir))) return;
    try {
      if (!this.validRoot() || !lstatSync(dir).isDirectory()) return;
      const entries = readdirSync(dir,{withFileTypes:true});
      for (const item of entries) {
        if (item.isFile() && /^(document\.pdf|page-\d{4}\.png|job\.json)$/.test(item.name))
          unlinkSync(path.join(dir,item.name));
      }
      if (!readdirSync(dir).length) rmdirSync(dir);
      this.pending.delete(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") this.pending.delete(dir);
      else this.pending.add(dir);
    }
  }
}
