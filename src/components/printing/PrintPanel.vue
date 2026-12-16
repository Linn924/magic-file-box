<script setup lang="ts">
import './print-panel.css';
import { onMounted, onBeforeUnmount, ref, watch, toRaw, computed } from "vue";
import type { PreviewFile } from "@shared/contracts";
import type {
  PdfPrintOptions,
  Printer,
  PrinterCapabilities,
} from "@shared/printing";
import { DEFAULT_AUTO_TRAY, paperSupportHint } from "@shared/printing";
import {PdfPaperPreview as PaperPreview} from "@/modules/pdf/printing";
import PrintOptions from "./PrintOptions.vue";
import { usePrintQueue } from "./usePrintQueue";
import { printError } from "./errorMessage";

const {
  files,
  deviceName,
  busy,
  stop,
  batchProgress,
  selectedCount,
  add,
  applyAll,
  move,
  start,
} = usePrintQueue();
let incomingCleanup: (() => void) | undefined;
let themeCleanup: (() => void) | undefined;
const pending: PreviewFile[] = [];
const visibleCount=ref(40);
const visibleRows=computed(()=>files.value.slice(0,visibleCount.value));
function removeFile(index:number){const row=files.value[index];window.localPreview.release(row.file.id);files.value.splice(index,1);}
function extendRows(event:Event){const box=event.target as HTMLElement;if(box.scrollTop+box.clientHeight>=box.scrollHeight-280&&visibleCount.value<files.value.length)visibleCount.value=Math.min(files.value.length,visibleCount.value+40);}
async function receive() {
  const incoming = await window.localPreview.printPanelFiles();
  if (busy.value) pending.push(...incoming);
  else add(incoming);
}
watch(busy, (value) => {
  window.localPreview.printPanelBusy(value);
  if (!value && pending.length) add(pending.splice(0));
});
async function preview(file: PreviewFile) {
  try {
    await window.localPreview.previewPrintFile(toRaw(file));
  } catch (e) {
    error.value = printError(e);
  }
}
function arrange() {
  void window.localPreview.arrangePrintWindows();
}
async function openQueue() {
  try {
    const msg = await window.localPreview.openPrintQueue();
    queueNote.value = msg;
  } catch (e) {
    error.value = printError(e);
  }
}
onBeforeUnmount(() => {
  unmounted = true;
  incomingCleanup?.();
  themeCleanup?.();
});
async function dropFiles(event: DragEvent) {
  if (busy.value) return;
  try {
    if (event.dataTransfer?.files.length)
      add(
        await window.localPreview.dropPrintPdfs(
          Array.from(event.dataTransfer.files),
        ),
      );
    error.value = "";
  } catch (e) {
    error.value = printError(e);
  }
}
const printers = ref<Printer[]>([]),
  printersLoading = ref(true),
  error = ref(""),
  queueNote = ref(""),
  printerCaps = ref<PrinterCapabilities | null>(null),
  capsLoading = ref(false);
let capsSeq = 0;
let unmounted = false;

async function loadCapabilities(name: string, refresh = false) {
  const seq = ++capsSeq;
  if (!name) {
    printerCaps.value = null;
    capsLoading.value = false;
    return;
  }
  capsLoading.value = true;
  try {
    const caps = await window.localPreview.printerCapabilities(name, refresh);
    if (unmounted || seq !== capsSeq || deviceName.value !== name) return;
    printerCaps.value = caps;
  } catch {
    if (unmounted || seq !== capsSeq || deviceName.value !== name) return;
    printerCaps.value = null;
  } finally {
    if (!unmounted && seq === capsSeq) capsLoading.value = false;
  }
}

watch(deviceName, (name) => {
  printerCaps.value = null;
  for (const row of files.value) row.options.tray = "auto";
  void loadCapabilities(name, false);
}, {flush:"sync"});

const availableTrays = computed(() =>
  printerCaps.value?.trays?.length ? printerCaps.value.trays : [DEFAULT_AUTO_TRAY],
);
const detectedTrays = computed(() =>
  availableTrays.value.filter((t) => !t.isAuto),
);

/** Prefer real Windows driver capabilities; fall back to driver string heuristics. */
const capabilities = computed(() => {
  const p = printers.value.find((x) => x.name === deviceName.value);
  const blob = `${p?.description || ""} ${p?.status || ""} ${p?.displayName || ""}`.toLowerCase();
  const fallbackDuplex =
    /duplex|双面|long.?edge|short.?edge/.test(blob) ||
    /pdf|virtual|虚拟/.test(p?.name?.toLowerCase() || "");
  const fallbackColor =
    !/mono|黑白|black.?only/.test(blob) &&
    (blob.includes("color") ||
      /pdf|virtual|虚拟/.test(p?.name?.toLowerCase() || "") ||
      !blob);
  const caps = printerCaps.value;
  if (caps?.source === "windows") {
    return {
      duplex: caps.duplex !== null ? caps.duplex : fallbackDuplex,
      color: caps.color !== null ? caps.color : fallbackColor,
    };
  }
  return { duplex: fallbackDuplex, color: fallbackColor };
});
function hintFor(row: { options: PdfPrintOptions }) {
  if (row.options.useSystemDialog) return {level:"info" as const,text:"请在系统打印对话框中确认纸张和纸盒。"};
  if (capsLoading.value) return null;
  if (row.options.tray && row.options.tray !== "auto" && !availableTrays.value.some(t=>t.key===row.options.tray))
    return {level:"warn" as const,text:"所选纸盒已失效，请重新选择或使用系统打印对话框。"};
  const p = printers.value.find((x) => x.name === deviceName.value);
  return paperSupportHint(
    row.options.paper,
    {
      name: deviceName.value,
      displayName: p?.displayName,
      description: p?.description,
      status: p?.status,
    },
    printerCaps.value ?? undefined,
    row.options.tray,
  );
}
function trayLabel(key?: string) {
  if (!key || key === "auto") return "自动选择";
  return availableTrays.value.find((t) => t.key === key)?.name || key;
}
/** Files that warn about paper support or tray loaded-paper mismatch. */
const paperWarnings = computed(() =>
  files.value
    .map((row) => ({ id: row.file.id, paper: row.options.paper, hint: hintFor(row) }))
    .filter((x) => x.hint),
);

onMounted(async () => {
  document.title = "打印设置";
  incomingCleanup = window.localPreview.onPrintIncoming(() => void receive());
  const apply = (s: import("@shared/contracts").Settings) => {
    document.documentElement.dataset.theme =
      s.theme === "system"
        ? matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : s.theme;
  };
  themeCleanup = window.localPreview.onSettings(apply);
  const printersTask = window.localPreview.printers();
  const settingsTask = window.localPreview.getSettings().then(apply);
  await Promise.all([receive(), settingsTask]);
  try {
    printers.value = await printersTask;
    const preferred =
      printers.value.find((p) => p.isDefault) ?? printers.value[0];
    deviceName.value = preferred?.name || "";
  } catch (e) {
    error.value = printError(e);
  } finally {
    printersLoading.value = false;
  }
});
async function choose() {
  try {
    add(await window.localPreview.selectPrintPdfs());
    error.value = "";
  } catch (e) {
    error.value = printError(e);
  }
}
const scaleLabel = (s?: string) =>
  ({ fit: "适合纸张", actual: "实际大小", shrink: "仅缩小" })[s || "fit"] ||
  "适合纸张";
const orderLabel = (o?: string) =>
  ({ reverse: "逆序", odd: "奇数页", even: "偶数页" })[o || "forward"] ||
  "顺序";
</script>
<template>
  <div class="print-workspace">
    <section
      @dragover.prevent
      @drop.prevent.stop="dropFiles"
      class="pdf-print-panel"
      role="dialog"
      aria-label="PDF 打印"
    >
      <header class="print-top">
        <h2>打印</h2>
        <div class="print-top-actions">
          <button
            type="button"
            class="icon-text-btn"
            title="并排查看"
            @click="arrange"
          >
            <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <rect x="2" y="3" width="5" height="10" rx="1" />
              <rect x="9" y="3" width="5" height="10" rx="1" />
            </svg>
            <span>并排查看</span>
          </button>
          <button
            type="button"
            class="open-print-queue icon-text-btn"
            title="系统打印机"
            @click="openQueue"
          >
            <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <path d="M4 6V2h8v4M4 12H3a1 1 0 0 1-1-1V7h12v4a1 1 0 0 1-1 1h-1M4 10h8v4H4z" />
            </svg>
            <span>系统打印机</span>
          </button>
        </div>
      </header>

      <div class="print-printer-bar">
        <label class="batch-printer">
          <span>打印机</span>
          <select v-model="deviceName" :disabled="busy">
            <option
              v-for="printer in printers"
              :key="printer.name"
              :value="printer.name"
            >
              {{ printer.displayName
              }}{{ printer.status ? " · " + printer.status : "" }}
            </option>
          </select>
        </label>
        <div class="capability-chips" aria-label="打印机能力提示">
          <span class="chip" :class="{ on: capabilities.color }">彩色</span>
          <span class="chip" :class="{ on: capabilities.duplex }">双面</span>
          <button
            type="button"
            class="icon-only-btn refresh-capabilities"
            :disabled="busy || !deviceName || capsLoading"
            title="重新检测打印机纸盒与能力"
            aria-label="重新检测打印机能力"
            @click="loadCapabilities(deviceName, true)"
          >
            <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5" />
              <path d="M13.5 2.5v3h-3" />
            </svg>
            <span class="sr-only">刷新打印机能力</span>
          </button>
        </div>
        <div v-if="deviceName" class="printer-trays-bar" aria-label="已检测纸盒">
          <span class="tray-label">纸盒</span>
          <span v-if="capsLoading" class="tray-meta">正在检测纸盒与纸张能力…</span>
          <template v-else-if="detectedTrays.length">
            <span
              v-for="tray in detectedTrays"
              :key="tray.key"
              class="tray-chip"
              :class="{ loaded: Boolean(tray.loadedPaper) }"
            >
              {{ tray.name }}<template v-if="tray.loadedPaper"> · {{ tray.loadedPaper }}</template>
            </span>
          </template>
          <span v-else class="tray-meta">{{ printerCaps?.warning || "驱动未公开具体纸盒，将使用自动选择" }}</span>
        </div>
      </div>

      <p v-if="!printersLoading && !printers.length" class="print-empty-warn">
        未找到打印机。可在 Windows 中添加，或使用「导出为 PDF」类虚拟打印机。
      </p>
      <p v-if="queueNote" class="queue-note" role="status">{{ queueNote }}</p>

      <p v-if="paperWarnings.length" class="paper-hint" :class="paperWarnings[0]!.hint!.level" role="status">
        {{ paperWarnings[0]!.hint!.text }}
      </p>

      <div v-if="!files.length" class="print-dropzone">
        <p>拖入文件，或</p>
        <button type="button" class="primary" @click="choose">添加文件</button>
      </div>

      <ol v-else class="print-files" @scroll.passive="extendRows">
        <li
          v-for="(row, index) in visibleRows"
          :key="row.file.id"
          class="print-file-card"
        >
          <div class="print-file-heading">
            <input
              type="checkbox"
              class="print-selected"
              v-model="row.selected"
              :disabled="busy"
              :aria-label="'打印 ' + row.file.name"
            /><button
              class="preview-print-file"
              :title="row.file.name"
              @click="preview(row.file)"
            >
              <span class="print-filename">{{ row.file.name }}</span></button
            ><span class="file-type-badge">{{ row.file.ext }}</span
            ><button
              type="button"
              class="icon-only-btn"
              :disabled="busy || index === 0"
              title="上移"
              aria-label="上移"
              @click="move(index, -1)"
            >
              <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                <path d="M3 10l5-5 5 5" />
              </svg></button
            ><button
              type="button"
              class="icon-only-btn"
              :disabled="busy || index === files.length - 1"
              title="下移"
              aria-label="下移"
              @click="move(index, 1)"
            >
              <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                <path d="M3 6l5 5 5-5" />
              </svg></button
            ><button
              type="button"
              class="icon-only-btn"
              :disabled="busy"
              title="移除"
              aria-label="移除"
              @click="removeFile(index)"
            >
              <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M3 5h10M6 5V3.5h4V5M5 5l.5 8h5L11 5M7 7.5v4M9 7.5v4" />
              </svg>
              <span class="sr-only">移除</span>
            </button>
          </div>
          <div class="print-file-summary">
              <span class="summary-line">
              {{ row.options.paper }}
              {{ row.options.landscape ? "横向" : "纵向" }} ·
              {{ row.options.copies }} 份 ·
              {{ row.options.range || "全部页" }}
              {{ scaleLabel(row.options.scale) }}
              <template v-if="row.options.pageOrder && row.options.pageOrder !== 'forward'">
                · {{ orderLabel(row.options.pageOrder) }}
              </template>
              <template v-if="row.options.tray && row.options.tray !== 'auto'">
                · {{ trayLabel(row.options.tray) }}
              </template>
              <template v-if="row.options.useSystemDialog">
                · 系统对话框
              </template>
              <span
                v-if="hintFor(row)"
                class="paper-chip"
                :class="hintFor(row)!.level"
                :title="hintFor(row)!.text"
              >纸张提示</span>
            </span>
            <button
              type="button"
              class="toggle-print-options icon-only-btn"
              :aria-expanded="row.expanded"
              :title="row.expanded ? '收起设置' : '设置'"
              :aria-label="row.expanded ? '收起设置' : '设置'"
              @click="row.expanded = !row.expanded"
            >
              <svg v-if="row.expanded" class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                <path d="M3 6l5 5 5-5" />
              </svg>
              <svg v-else class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
                <path d="M3 5h10M3 8h10M3 11h10" />
                <circle cx="6" cy="5" r="1.2" fill="currentColor" stroke="none" />
                <circle cx="10" cy="8" r="1.2" fill="currentColor" stroke="none" />
                <circle cx="7" cy="11" r="1.2" fill="currentColor" stroke="none" />
              </svg>
              <span class="sr-only">{{ row.expanded ? "收起" : "设置" }}</span>
            </button>
          </div>
          <div class="print-file-body">
            <div class="print-side">
              <PaperPreview
                v-if="row.expanded"
                class="print-paper-preview"
                :file="row.file"
                :options="row.options"
              />
            </div>
            <div class="print-options-pane">
              <PrintOptions
                v-if="row.expanded"
                :model-value="row.options"
                :busy="busy || capsLoading"
                :trays="availableTrays"
                :paper-hint="hintFor(row)"
              />
            </div>
          </div>
          <div class="print-file-bottom">
            <span class="print-status" :class="row.statusKind">{{ row.status }}</span
            ><button
              class="apply-print-all"
              :disabled="busy"
              @click="applyAll(row)"
            >
              应用到全部
            </button>
          </div>
        </li>
      </ol>

      <p v-if="error" role="alert">{{ error }}</p>
      <footer class="print-footer">
        <span class="print-foot-note">{{ batchProgress ? `批量进度 ${batchProgress}` : '提交后进入系统队列，是否出纸以队列为准' }}</span>
        <button type="button" :disabled="busy" @click="choose">添加文件</button>
        <button v-if="busy" type="button" @click="stop = true" :disabled="stop">
          {{ stop ? "将停止" : "停止后续任务" }}
        </button>
        <button
          v-else
          type="button"
          class="primary print-go"
          :disabled="!selectedCount || !deviceName || capsLoading"
          @click="!capsLoading && start()"
        >
          打印所选文件（{{ selectedCount }}）
        </button>
      </footer>
    </section>
  </div>
</template>
