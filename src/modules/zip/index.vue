<script setup lang="ts">
import "./styles/index.css";
import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import type JSZip from "jszip";
import type { PreviewProps } from "@/modules/types";
import { defaults } from "@shared/settings";
import { previewError } from "@shared/previewError";
import { appSettingsKey } from "@/composables/appContext";
import { usePreviewNotice } from "@/composables/usePreviewNotice";
import ToolButton from "@/components/ui/ToolButton.vue";
import { fileSize } from "@/utils/formatters";
import {
  parseZipArchive,
  readZipEntryBytes,
  type ZipArchiveSummary,
  type ZipEntryInfo,
  type ZipTreeNode,
} from "./core/archive";

interface FlatZipRow {
  key: string;
  isDir: boolean;
  depth: number;
  name: string;
  path: string;
  dirPath: string;
  fileCount: number;
  entry?: ZipEntryInfo;
}

const props = defineProps<PreviewProps>();
const emit = defineEmits<{
  ready: [];
  error: [message: string];
  "update:zoom": [value: number];
}>();

const appSettings = inject(appSettingsKey, ref({ ...defaults }));
const query = ref("");
const searchInput = ref<HTMLInputElement>();
const inlineError = ref("");
const busyPath = ref("");
const expandedDirs = ref(new Set<string>());

const zipInstance = shallowRef<JSZip>();
const allEntries = shallowRef<ZipEntryInfo[]>([]);
const tree = shallowRef<ZipTreeNode[]>([]);
const summary = ref<ZipArchiveSummary>({
  totalFiles: 0,
  totalDirs: 0,
  previewableFiles: 0,
  totalUncompressedBytes: 0,
  truncated: false,
  hasEncrypted: false,
});

let disposed = false;

const archiveNotice = computed(() => {
  const parts: string[] = [];
  if (summary.value.truncated) {
    parts.push("压缩包条目超过 10,000 项，仅显示前 10,000 条记录。");
  }
  if (summary.value.hasEncrypted) {
    parts.push("包含加密条目，无法直接预览加密文件。");
  }
  return parts.join(" ");
});
usePreviewNotice("zip-archive", archiveNotice);

const normalizedQuery = computed(() => query.value.trim().toLowerCase());

const allDirsExpanded = computed(() => {
  if (!summary.value.totalDirs) return false;
  return expandedDirs.value.size >= summary.value.totalDirs;
});

const visibleRows = computed<FlatZipRow[]>(() => {
  const q = normalizedQuery.value;
  if (q) {
    const matched: FlatZipRow[] = [];
    for (const entry of allEntries.value) {
      if (
        entry.name.toLowerCase().includes(q) ||
        entry.path.toLowerCase().includes(q)
      ) {
        matched.push({
          key: `file:${entry.path}`,
          isDir: false,
          depth: 0,
          name: entry.name,
          path: entry.path,
          dirPath: entry.dirPath,
          fileCount: 0,
          entry,
        });
      }
    }
    return matched;
  }

  const rows: FlatZipRow[] = [];
  const walk = (nodes: ZipTreeNode[]) => {
    for (const node of nodes) {
      rows.push({
        key: `${node.isDir ? "dir" : "file"}:${node.path}`,
        isDir: node.isDir,
        depth: node.depth,
        name: node.name,
        path: node.path,
        dirPath: node.entry?.dirPath || "",
        fileCount: node.fileCount,
        entry: node.entry,
      });
      if (node.isDir && expandedDirs.value.has(node.path)) {
        walk(node.children);
      }
    }
  };
  walk(tree.value);
  return rows;
});

function formatEntryDate(date: Date): string {
  if (!date || Number.isNaN(date.getTime()) || date.getTime() <= 0) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

function toggleDir(dirPath: string) {
  const next = new Set(expandedDirs.value);
  if (next.has(dirPath)) next.delete(dirPath);
  else next.add(dirPath);
  expandedDirs.value = next;
}

function collectAllDirPaths(nodes: ZipTreeNode[], out: Set<string>) {
  for (const node of nodes) {
    if (node.isDir) {
      out.add(node.path);
      collectAllDirPaths(node.children, out);
    }
  }
}

function toggleAllDirs() {
  if (allDirsExpanded.value) {
    expandedDirs.value = new Set();
    return;
  }
  const all = new Set<string>();
  collectAllDirPaths(tree.value, all);
  expandedDirs.value = all;
}

async function openEntry(entry: ZipEntryInfo) {
  if (!entry.supported || !zipInstance.value || busyPath.value) return;
  inlineError.value = "";
  busyPath.value = entry.path;
  try {
    const bytes = await readZipEntryBytes(zipInstance.value, entry.rawPath);
    if (disposed) return;
    await window.localPreview.openMemoryFile(props.file.id, entry.name, bytes, true);
  } catch (err) {
    if (!disposed) {
      inlineError.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    busyPath.value = "";
  }
}

async function printEntry(entry: ZipEntryInfo) {
  if (!entry.printable || !zipInstance.value || busyPath.value) return;
  inlineError.value = "";
  busyPath.value = entry.path;
  let tempId = "";
  try {
    const bytes = await readZipEntryBytes(zipInstance.value, entry.rawPath);
    if (disposed) return;
    const vf = await window.localPreview.openMemoryFile(
      props.file.id,
      entry.name,
      bytes,
      false,
    );
    tempId = vf.id;
    if (disposed) return;
    await window.localPreview.openPrintPanel([vf]);
  } catch (err) {
    if (!disposed) {
      inlineError.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (tempId) window.localPreview.release(tempId);
    busyPath.value = "";
  }
}

onMounted(async () => {
  try {
    const parsed = await parseZipArchive(
      props.file.bytes,
      appSettings.value.languageMappings,
    );
    if (disposed) return;
    zipInstance.value = parsed.zip;
    allEntries.value = parsed.entries;
    tree.value = parsed.tree;
    summary.value = parsed.summary;

    const initial = new Set<string>();
    if (parsed.summary.totalFiles <= 80) {
      collectAllDirPaths(parsed.tree, initial);
    } else {
      for (const node of parsed.tree) {
        if (node.isDir) initial.add(node.path);
      }
    }
    expandedDirs.value = initial;
    emit("ready");
  } catch (err) {
    if (!disposed) emit("error", previewError(err, "压缩包"));
  }
});

onBeforeUnmount(() => {
  disposed = true;
  zipInstance.value = undefined;
  allEntries.value = [];
  tree.value = [];
});
</script>

<template>
  <section class="zip-pane">
    <Teleport :to="`[data-file-id='${file.id}'] .file-details`" defer>
      <span class="zip-summary-detail">
        {{ summary.totalFiles }} 个文件 · {{ summary.previewableFiles }} 项可预览
      </span>
    </Teleport>

    <header class="zip-toolbar">
      <div class="zip-search-box">
        <input
          ref="searchInput"
          v-model="query"
          type="text"
          class="zip-search-input"
          aria-label="搜索压缩包内文件"
          placeholder="搜索包内文件名或路径…"
        />
        <ToolButton
          v-if="query"
          class="zip-search-clear"
          icon="cancel"
          title="清除搜索"
          @click="query = ''; searchInput?.focus({ preventScroll: true })"
        />
      </div>
      <button
        v-if="summary.totalDirs > 0 && !normalizedQuery"
        type="button"
        class="zip-expand-toggle"
        @click="toggleAllDirs"
      >
        {{ allDirsExpanded ? "全部折叠" : "全部展开" }}
      </button>
      <span class="zip-size-total">
        原始总大小 {{ fileSize(summary.totalUncompressedBytes) }}
      </span>
    </header>

    <div v-if="inlineError" class="zip-inline-error" role="alert">
      <span>{{ inlineError }}</span>
      <button type="button" class="zip-inline-close" @click="inlineError = ''">关闭</button>
    </div>

    <div class="zip-list" role="tree" aria-label="压缩包目录内容">
      <div v-if="!summary.totalFiles" class="zip-empty">
        该压缩包为空。
      </div>
      <div v-else-if="!visibleRows.length" class="zip-empty">
        未找到匹配「{{ query.trim() }}」的压缩包条目。
      </div>
      <template v-else>
        <div
          v-for="row in visibleRows"
          :key="row.key"
          class="zip-row"
          :class="{
            'is-dir': row.isDir,
            'is-file': !row.isDir,
            'is-unsupported': !row.isDir && !row.entry?.supported,
            'is-busy': !row.isDir && busyPath === row.path,
          }"
          :style="{ paddingLeft: `${12 + row.depth * 20}px` }"
          role="treeitem"
          :aria-expanded="row.isDir ? expandedDirs.has(row.path) : undefined"
          @click="row.isDir ? toggleDir(row.path) : undefined"
          @dblclick="!row.isDir && row.entry?.supported ? openEntry(row.entry) : undefined"
        >
          <span v-if="row.isDir" class="zip-dir-caret">
            {{ expandedDirs.has(row.path) ? "▾" : "▸" }}
          </span>
          <span v-else class="zip-ext-badge">
            {{ row.entry?.ext ? row.entry.ext.toUpperCase() : "FILE" }}
          </span>

          <div class="zip-name-col">
            <span class="zip-entry-name" :title="row.path">{{ row.name }}</span>
            <small v-if="normalizedQuery && row.dirPath" class="zip-entry-subpath">
              {{ row.dirPath }}
            </small>
          </div>

          <span class="zip-meta-col">
            <template v-if="row.isDir">
              {{ row.fileCount }} 项
            </template>
            <template v-else-if="row.entry">
              <span class="zip-entry-date">{{ formatEntryDate(row.entry.date) }}</span>
              <span class="zip-entry-size">{{ fileSize(row.entry.size) }}</span>
            </template>
          </span>

          <div v-if="!row.isDir && row.entry" class="zip-actions-col">
            <button
              v-if="row.entry.supported"
              type="button"
              class="zip-open-btn"
              :disabled="Boolean(busyPath)"
              @click.stop="openEntry(row.entry)"
            >
              {{ busyPath === row.path ? "打开中…" : "打开预览" }}
            </button>
            <span v-else class="zip-unsupported">
              {{ row.entry.encrypted ? "已加密" : "暂不支持" }}
            </span>

            <ToolButton
              v-if="row.entry.printable"
              class="zip-print-btn"
              icon="print"
              title="直接打印此文件"
              :disabled="Boolean(busyPath)"
              @click.stop="printEntry(row.entry)"
            />
          </div>
        </div>
      </template>
    </div>
  </section>
</template>
