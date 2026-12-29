import JSZip from "jszip";
import { isSupportedFileName, type LanguageMappingRule } from "@shared/languageMapping";
import { isPrintableFile } from "@shared/printing";

export const MAX_ZIP_ENTRIES = 10_000;
export const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;

export interface ZipEntryInfo {
  rawPath: string;
  path: string;
  dirPath: string;
  name: string;
  ext: string;
  isDir: boolean;
  size: number;
  compressedSize: number;
  date: Date;
  encrypted: boolean;
  supported: boolean;
  printable: boolean;
}

export interface ZipTreeNode {
  path: string;
  name: string;
  isDir: boolean;
  depth: number;
  entry?: ZipEntryInfo;
  children: ZipTreeNode[];
  fileCount: number;
}

export interface ZipArchiveSummary {
  totalFiles: number;
  totalDirs: number;
  previewableFiles: number;
  totalUncompressedBytes: number;
  truncated: boolean;
  hasEncrypted: boolean;
}

export interface ParsedZipArchive {
  zip: JSZip;
  entries: ZipEntryInfo[];
  tree: ZipTreeNode[];
  summary: ZipArchiveSummary;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function normalizeZipPath(raw: string): string {
  const parts: string[] = [];
  for (const segment of String(raw || "").replace(/\\/g, "/").split("/")) {
    const trimmed = segment.trim();
    if (!trimmed || trimmed === "." || trimmed === "..") continue;
    parts.push(trimmed);
  }
  return parts.join("/");
}

function getEntryMetrics(object: JSZip.JSZipObject): {
  size: number;
  compressedSize: number;
  encrypted: boolean;
} {
  const internal = object as unknown as {
    _data?: { uncompressedSize?: number; compressedSize?: number };
    options?: { encrypted?: boolean };
  };
  return {
    size: Number.isFinite(internal._data?.uncompressedSize) ? Number(internal._data!.uncompressedSize) : 0,
    compressedSize: Number.isFinite(internal._data?.compressedSize)
      ? Number(internal._data!.compressedSize)
      : 0,
    encrypted: Boolean(internal.options?.encrypted),
  };
}

function sortTreeNodes(nodes: ZipTreeNode[]): void {
  nodes.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return collator.compare(a.name, b.name);
  });
  for (const node of nodes) {
    if (node.isDir && node.children.length) sortTreeNodes(node.children);
  }
}

function countChildFiles(node: ZipTreeNode): number {
  if (!node.isDir) return 1;
  let count = 0;
  for (const child of node.children) {
    count += countChildFiles(child);
  }
  node.fileCount = count;
  return count;
}

export async function parseZipArchive(
  bytes: Uint8Array,
  rules: readonly LanguageMappingRule[] = [],
): Promise<ParsedZipArchive> {
  const zip = await JSZip.loadAsync(bytes);
  const entries: ZipEntryInfo[] = [];
  const root: ZipTreeNode[] = [];
  const dirNodes = new Map<string, ZipTreeNode>();
  const seenFilePaths = new Set<string>();

  let totalFiles = 0;
  let previewableFiles = 0;
  let totalUncompressedBytes = 0;
  let truncated = false;
  let hasEncrypted = false;
  let scanned = 0;

  const ensureDir = (dirPath: string): ZipTreeNode | undefined => {
    if (!dirPath) return undefined;
    const existing = dirNodes.get(dirPath);
    if (existing) return existing;
    const segments = dirPath.split("/");
    let currentPath = "";
    let parentList = root;
    let currentNode: ZipTreeNode | undefined;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let node = dirNodes.get(currentPath);
      if (!node) {
        node = {
          path: currentPath,
          name: seg,
          isDir: true,
          depth: i,
          children: [],
          fileCount: 0,
        };
        dirNodes.set(currentPath, node);
        parentList.push(node);
      }
      currentNode = node;
      parentList = node.children;
    }
    return currentNode;
  };

  for (const [rawPath, obj] of Object.entries(zip.files)) {
    if (scanned >= MAX_ZIP_ENTRIES) {
      truncated = true;
      break;
    }
    scanned++;
    const normalized = normalizeZipPath(rawPath);
    if (!normalized) continue;
    const metrics = getEntryMetrics(obj);
    if (metrics.encrypted) hasEncrypted = true;

    if (obj.dir) {
      ensureDir(normalized);
      continue;
    }
    if (seenFilePaths.has(normalized)) continue;
    seenFilePaths.add(normalized);

    const slash = normalized.lastIndexOf("/");
    const dirPath = slash >= 0 ? normalized.slice(0, slash) : "";
    const name = slash >= 0 ? normalized.slice(slash + 1) : normalized;
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
    const withinBudget = metrics.size <= MAX_ZIP_ENTRY_BYTES;
    const supported = !metrics.encrypted && withinBudget && isSupportedFileName(name, rules);
    const printable = supported && isPrintableFile({ name, ext }, rules);

    const info: ZipEntryInfo = {
      rawPath,
      path: normalized,
      dirPath,
      name,
      ext,
      isDir: false,
      size: metrics.size,
      compressedSize: metrics.compressedSize,
      date: obj.date instanceof Date ? obj.date : new Date(0),
      encrypted: metrics.encrypted,
      supported,
      printable,
    };
    entries.push(info);
    totalFiles++;
    if (supported) previewableFiles++;
    totalUncompressedBytes += metrics.size;

    const parent = ensureDir(dirPath);
    const targetList = parent ? parent.children : root;
    targetList.push({
      path: normalized,
      name,
      isDir: false,
      depth: dirPath ? dirPath.split("/").length : 0,
      entry: info,
      children: [],
      fileCount: 0,
    });
  }

  sortTreeNodes(root);
  for (const node of root) countChildFiles(node);

  return {
    zip,
    entries,
    tree: root,
    summary: {
      totalFiles,
      totalDirs: dirNodes.size,
      previewableFiles,
      totalUncompressedBytes,
      truncated,
      hasEncrypted,
    },
  };
}

export async function readZipEntryBytes(
  zip: JSZip,
  rawPath: string,
): Promise<Uint8Array> {
  const item = zip.file(rawPath);
  if (!item || item.dir) {
    throw new Error("压缩包中未找到该文件。");
  }
  const metrics = getEntryMetrics(item);
  if (metrics.encrypted) {
    throw new Error("该条目已加密，暂不支持在应用内解密读取。");
  }
  if (metrics.size > MAX_ZIP_ENTRY_BYTES) {
    throw new Error("该文件超过 64 MiB 内存预览上限。");
  }
  try {
    const bytes = await item.async("uint8array");
    if (bytes.byteLength > MAX_ZIP_ENTRY_BYTES) {
      throw new Error("该文件超过 64 MiB 内存预览上限。");
    }
    return bytes;
  } catch (err) {
    if (err instanceof Error && err.message.includes("64 MiB")) throw err;
    throw new Error("无法读取该条目（可能已加密或已损坏）。");
  }
}
