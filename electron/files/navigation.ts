import { readdir } from "node:fs/promises";
import path from "node:path";
import { ipcMain } from "electron";
import type { FileChangeStatus, PreviewFile, SiblingInfo } from "@shared/contracts";
import { isSupportedFileName } from "@shared/languageMapping";
import { trusted } from "../security";
import {
  checkPreparedFileChanged,
  createMemoryPreviewFile,
  discardUnownedFiles,
  getLanguageMappings,
  ownsPreparedFile,
  preparePreviewFile,
  preparedFilePath,
  refreshPreparedFile,
} from "./";
import { registerFiles } from "./transfers";

const MAX_DIR_ENTRIES = 10_000;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function sameFileName(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

async function listSiblingNames(filePath: string): Promise<{
  dir: string;
  names: string[];
  index: number;
}> {
  const dir = path.dirname(filePath);
  const currentName = path.basename(filePath);
  const rules = getLanguageMappings();
  const entries = await readdir(dir, { withFileTypes: true });
  const names: string[] = [];
  let scanned = 0;
  for (const entry of entries) {
    if (scanned >= MAX_DIR_ENTRIES) break;
    scanned++;
    if (!entry.isFile()) continue;
    if (sameFileName(entry.name, currentName) || isSupportedFileName(entry.name, rules)) {
      names.push(entry.name);
    }
  }
  names.sort(collator.compare);
  const index = names.findIndex((name) => sameFileName(name, currentName));
  return { dir, names, index };
}

export function setupFileNavigation() {
  ipcMain.handle("preview:sibling-info", async (event, id: string): Promise<SiblingInfo> => {
    trusted(event);
    if (!ownsPreparedFile(event.sender.id, id)) {
      return { index: -1, total: 0, hasPrev: false, hasNext: false };
    }
    try {
      const filePath = preparedFilePath(event.sender.id, id);
      const { names, index } = await listSiblingNames(filePath);
      if (index < 0 || !names.length) {
        return { index: -1, total: 0, hasPrev: false, hasNext: false };
      }
      const hasPrev = index > 0;
      const hasNext = index < names.length - 1;
      return {
        index,
        total: names.length,
        hasPrev,
        hasNext,
        prevName: hasPrev ? names[index - 1] : undefined,
        nextName: hasNext ? names[index + 1] : undefined,
      };
    } catch {
      return { index: -1, total: 0, hasPrev: false, hasNext: false };
    }
  });

  ipcMain.handle(
    "preview:open-sibling",
    async (event, id: string, direction: -1 | 1): Promise<PreviewFile | null> => {
      trusted(event);
      if (direction !== -1 && direction !== 1) return null;
      if (!ownsPreparedFile(event.sender.id, id)) return null;
      try {
        const filePath = preparedFilePath(event.sender.id, id);
        const { dir, names, index } = await listSiblingNames(filePath);
        if (index < 0) return null;
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= names.length) return null;
        const targetPath = path.join(dir, names[targetIndex]);
        const nextFile = await preparePreviewFile(targetPath);
        if (event.sender.isDestroyed()) {
          discardUnownedFiles([nextFile]);
          return null;
        }
        registerFiles(event.sender.id, [nextFile]);
        return nextFile;
      } catch {
        return null;
      }
    },
  );

  ipcMain.handle("preview:check-changed", async (event, id: string): Promise<FileChangeStatus> => {
    trusted(event);
    return checkPreparedFileChanged(event.sender.id, id);
  });

  ipcMain.handle(
    "preview:refresh-file",
    async (event, id: string, ignoreOnly?: boolean): Promise<PreviewFile | null> => {
      trusted(event);
      return refreshPreparedFile(event.sender.id, id, ignoreOnly === true);
    },
  );

  ipcMain.handle(
    "preview:open-memory-file",
    async (
      event,
      parentId: string,
      name: string,
      bytes: Uint8Array,
      openTab = true,
    ): Promise<PreviewFile> => {
      trusted(event);
      const file = createMemoryPreviewFile(event.sender.id, parentId, name, bytes);
      if (event.sender.isDestroyed()) {
        discardUnownedFiles([file]);
        throw Error("预览窗口已关闭。");
      }
      registerFiles(event.sender.id, [file]);
      if (openTab !== false && !event.sender.isDestroyed()) {
        event.sender.send("preview:incoming", file);
      }
      return file;
    },
  );
}
