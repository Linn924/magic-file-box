<script setup lang="ts">
import "./print-panel.css";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  toRaw,
  watch,
} from "vue";
import type { PreviewFile } from "@shared/contracts";
import type {
  PdfPrintOptions,
  PrintPaperSize,
  Printer,
  PrinterCapabilities,
} from "@shared/printing";
import {
  DEFAULT_AUTO_TRAY,
  isVirtualPrinterName,
  matchingTrays,
  paperSupportHint,
} from "@shared/printing";
import PaperPreview from "./PaperPreview.vue";
import PrintOptions from "./PrintOptions.vue";
import { selectPrintPaper, usePrintQueue, type PrintRow } from "./usePrintQueue";
import { printError } from "./errorMessage";

const STANDARD_PAPERS = new Set<PrintPaperSize>([
  "A3",
  "A4",
  "A5",
  "A6",
  "Letter",
  "Legal",
]);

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
const initialLoading = ref(true);
const visibleCount = ref(40);
const visibleRows = computed(() => files.value.slice(0, visibleCount.value));
const activeFileId = ref("");
const moreOpen = ref(false);
const queueListEl = ref<HTMLElement | null>(null);

const isBatch = computed(() => files.value.length > 1);
const activeRow = computed(
  () => files.value.find((r) => r.file.id === activeFileId.value) ?? files.value[0],
);
const allSelected = computed(
  () => files.value.length > 0 && files.value.every((r) => r.selected),
);

function syncActiveFile() {
  if (!files.value.length) {
    activeFileId.value = "";
    return;
  }
  if (!files.value.some((r) => r.file.id === activeFileId.value)) {
    activeFileId.value = files.value[0]!.file.id;
  }
}

watch(
  () => files.value.map((r) => r.file.id),
  () => syncActiveFile(),
  { immediate: true },
);

type ToastTone = "success" | "info" | "warn";
interface PrintToastItem {
  id: number;
  text: string;
  tone: ToastTone;
}
const MAX_TOASTS = 4;
const TOAST_DURATION_MS = 2500;
const toasts = ref<PrintToastItem[]>([]);
const appliedAllCount = ref(0);
const appliedFlash = ref(false);
const movedFileId = ref("");
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
let applyBtnTimer: ReturnType<typeof setTimeout> | undefined;
let applyFlashTimer: ReturnType<typeof setTimeout> | undefined;
let moveFlashTimer: ReturnType<typeof setTimeout> | undefined;
let toastSeq = 0;

function dismissToast(id: number) {
  const timer = toastTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    toastTimers.delete(id);
  }
  const idx = toasts.value.findIndex((item) => item.id === id);
  if (idx >= 0) toasts.value.splice(idx, 1);
}

function showToast(text: string, tone: ToastTone = "info") {
  const trimmed = text.trim();
  if (!trimmed || unmounted) return;
  const id = ++toastSeq;
  toasts.value.push({ id, text: trimmed, tone });
  while (toasts.value.length > MAX_TOASTS) {
    const oldest = toasts.value[0];
    if (oldest) dismissToast(oldest.id);
  }
  const timer = setTimeout(() => dismissToast(id), TOAST_DURATION_MS);
  toastTimers.set(id, timer);
}

function removeFile(index: number) {
  const row = files.value[index];
  if (!row) return;
  const removingActive = row.file.id === activeFileId.value;
  window.localPreview.release(row.file.id);
  files.value.splice(index, 1);
  if (removingActive && files.value.length) {
    activeFileId.value = files.value[Math.min(index, files.value.length - 1)]!.file.id;
  }
  showToast(`已从列表移除「${row.file.name}」`, "info");
  void receive(false).catch(() => {});
}

function toggleSelectAll() {
  const next = !allSelected.value;
  for (const row of files.value) row.selected = next;
  showToast(next ? `已全选全部 ${files.value.length} 个文件` : "已取消全选", "info");
}

function extendRows(event: Event) {
  const box = event.target as HTMLElement;
  if (
    box.scrollTop + box.clientHeight >= box.scrollHeight - 280 &&
    visibleCount.value < files.value.length
  ) {
    visibleCount.value = Math.min(files.value.length, visibleCount.value + 40);
  }
}

async function scrollQueueToBottom() {
  await nextTick();
  if (queueListEl.value) {
    queueListEl.value.scrollTop = queueListEl.value.scrollHeight;
  }
}

const availableTabs = ref(0);
let tabsSyncSeq = 0;
function currentQueueIds() {
  return [...files.value.map((r) => r.file.id), ...pending.map((f) => f.id)];
}
async function addWindowFiles() {
  try {
    await receive(true);
    error.value = '';
  } catch (e) {
    error.value = printError(e);
  }
}
async function receive(includeTabs = false) {
  const seq = ++tabsSyncSeq;
  const { files: incoming, available } = await window.localPreview.printPanelFiles(
    includeTabs,
    currentQueueIds(),
  );
  if (unmounted) return;
  if (seq === tabsSyncSeq) availableTabs.value = available;
  if (busy.value) {
    pending.push(...incoming);
    if (includeTabs) {
      if (incoming.length) showToast(`已排队待添加 ${incoming.length} 个标签文件`, "success");
      else showToast("原预览窗口中没有可添加的其他文件", "warn");
    }
    return;
  }
  const result = add(incoming);
  if (includeTabs) {
    if (result.added > 0) showToast(`已添加 ${result.added} 个其他标签文件`, "success");
    else showToast("原预览窗口中没有可添加的其他文件", "warn");
  }
}

watch(busy, (value) => {
  window.localPreview.printPanelBusy(value);
  if (!value && pending.length) {
    const items = pending.splice(0);
    const result = add(items);
    if (result.added > 0) {
      showToast(`已添加排队的 ${result.added} 个文件`, "success");
    }
  }
});

async function preview(file: PreviewFile) {
  try {
    await window.localPreview.previewPrintFile(toRaw(file));
    showToast(`已在预览窗口打开「${file.name}」`, "info");
  } catch (e) {
    error.value = printError(e);
  }
}

async function arrange() {
  try {
    const ok = await window.localPreview.arrangePrintWindows();
    if (ok) {
      showToast("已将预览窗口与打印设置并排排列", "success");
    } else {
      showToast("原预览窗口已关闭，可点击文件名重新打开预览", "warn");
    }
  } catch (e) {
    error.value = printError(e);
  }
}

async function openQueue() {
  try {
    const msg = await window.localPreview.openPrintQueue();
    showToast(msg || "已打开系统打印机队列", "info");
  } catch (e) {
    error.value = printError(e);
  }
}

onBeforeUnmount(() => {
  unmounted = true;
  for (const timer of toastTimers.values()) clearTimeout(timer);
  toastTimers.clear();
  clearTimeout(applyBtnTimer);
  clearTimeout(applyFlashTimer);
  clearTimeout(moveFlashTimer);
  incomingCleanup?.();
  themeCleanup?.();
});

function reportAdded(selected: PreviewFile[], result: { added: number; skipped: number }) {
  if (!selected.length) return;
  if (result.added > 0 && result.skipped > 0) {
    showToast(`已添加 ${result.added} 个文件，${result.skipped} 个已在列表中`, "success");
  } else if (result.added > 0) {
    showToast(`已添加 ${result.added} 个文件`, "success");
  } else if (result.skipped > 0) {
    showToast("所选文件已在打印列表中", "info");
  }
}

async function dropFiles(event: DragEvent) {
  if (busy.value) {
    showToast("正在提交打印，请等待当前任务完成后再添加文件", "warn");
    return;
  }
  try {
    if (event.dataTransfer?.files.length) {
      const before = files.value.length;
      const dropped = await window.localPreview.dropPrintPdfs(
        Array.from(event.dataTransfer.files),
      );
      const result = add(dropped);
      reportAdded(dropped, result);
      if (files.value.length > before) {
        activeFileId.value = files.value[before]!.file.id;
        if (files.value.length <= visibleCount.value) {
          await scrollQueueToBottom();
        }
      }
    }
    error.value = "";
  } catch (e) {
    error.value = printError(e);
  }
}

const printers = ref<Printer[]>([]),
  printersLoading = ref(true),
  error = ref(""),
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
    if (refresh) {
      if (detectedTrays.value.length > 0) {
        showToast(`已刷新打印机能力（检测到 ${detectedTrays.value.length} 个纸盒）`, "success");
      } else if (caps.warning) {
        showToast(`已刷新：${caps.warning}`, "info");
      } else {
        showToast("已刷新打印机能力", "success");
      }
    }
  } catch {
    if (unmounted || seq !== capsSeq || deviceName.value !== name) return;
    printerCaps.value = null;
    if (refresh) {
      showToast("刷新打印机能力失败，请检查驱动状态", "warn");
    }
  } finally {
    if (!unmounted && seq === capsSeq) capsLoading.value = false;
  }
}

watch(
  deviceName,
  (name, prevName) => {
    const hadCustomTray =
      Boolean(prevName) &&
      files.value.some((row) => row.options.tray && row.options.tray !== "auto");
    printerCaps.value = null;
    for (const row of files.value) row.options.tray = "auto";
    if (hadCustomTray) {
      showToast("已切换打印机，纸盒已重置为自动选择", "info");
    }
    void loadCapabilities(name, false);
  },
  { flush: "sync" },
);

const availableTrays = computed(() =>
  printerCaps.value?.trays?.length ? printerCaps.value.trays : [DEFAULT_AUTO_TRAY],
);
const detectedTrays = computed(() =>
  availableTrays.value.filter((t) => !t.isAuto),
);
const isVirtualPrinter = computed(
  () =>
    Boolean(
      deviceName.value &&
        isVirtualPrinterName(deviceName.value) &&
        printerCaps.value?.source !== "windows",
    ),
);

const printerSubline = computed(() => {
  if (capsLoading.value) return "正在检测纸盒与纸张能力…";
  if (detectedTrays.value.length) {
    const desc = detectedTrays.value
      .map((t) => (t.loadedPaper ? `${t.name} (${t.loadedPaper})` : t.name))
      .join(" · ");
    return `已检测：${desc}`;
  }
  if (printerCaps.value?.warning) return printerCaps.value.warning;
  return "驱动未公开具体纸盒，将使用自动选择";
});

// Only explicit driver negatives can override user choices.
const capabilities = computed(() => {
  const caps = printerCaps.value;
  const known = !capsLoading.value && caps?.source === "windows";
  return { color: !known || caps.color !== false, duplex: !known || caps.duplex !== false };
});
const constrained = ref(new Map<string, {color:boolean;duplex:boolean}>());
watch([capabilities, () => files.value.map(row=>row.file.id)], ([caps]) => {
  const changes = new Map<string,{color:boolean;duplex:boolean}>();
  for (const row of files.value) {
    const previous = constrained.value.get(row.file.id);
    const color = !caps.color && (row.options.color || !!previous?.color);
    const duplex = !caps.duplex && (row.options.duplex !== "simplex" || !!previous?.duplex);
    if (color) row.options.color = false;
    if (duplex) row.options.duplex = "simplex";
    if (color || duplex) changes.set(row.file.id,{color,duplex});
  }
  constrained.value = changes;
}, {flush:"pre"});

const autoMatchedTrayName = computed(() => {
  const row = activeRow.value;
  const caps = printerCaps.value;
  if (!row || caps?.source !== "windows") return "";
  const matches = matchingTrays(caps, row.options.paper);
  if (matches.length === 1) {
    return `${matches[0]!.name} · ${row.options.paper}`;
  }
  return "";
});

function hintFor(row: { options: PdfPrintOptions }) {
  if (row.options.useSystemDialog) return null;
  if (capsLoading.value) return null;
  if (
    row.options.tray &&
    row.options.tray !== "auto" &&
    !availableTrays.value.some((t) => t.key === row.options.tray)
  ) {
    return {
      level: "warn" as const,
      text: "所选纸盒已失效，请重新选择或使用系统打印对话框。",
    };
  }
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

interface WarnAction {
  label: string;
  run: () => void;
}

function buildQuickActions(row: PrintRow): WarnAction[] {
  const caps = printerCaps.value;
  const actions: WarnAction[] = [];
  if (
    row.options.tray &&
    row.options.tray !== "auto" &&
    !availableTrays.value.some((t) => t.key === row.options.tray)
  ) {
    actions.push({
      label: "改为自动选择",
      run: () => {
        row.options.tray = "auto";
        showToast("已恢复自动选择纸盒", "success");
      },
    });
    return actions;
  }
  if (!caps || caps.source !== "windows") return actions;

  if (
    caps.papers.length > 0 &&
    !caps.papers.some((p) => p.standard === row.options.paper)
  ) {
    const supported =
      caps.papers.find((p) => p.standard === "A4")?.standard ??
      caps.papers.find((p) => p.standard)?.standard;
    if (supported) {
      actions.push({
        label: `改用 ${supported}`,
        run: () => {
          selectPrintPaper(row.options, supported);
          showToast(`已改用 ${supported} 纸张`, "success");
        },
      });
    }
    actions.push({
      label: "系统对话框",
      run: () => {
        row.options.useSystemDialog = true;
        moreOpen.value = true;
        showToast("已切换为使用系统打印对话框", "info");
      },
    });
    return actions;
  }

  const loadedTrays = caps.trays.filter((t) => !t.isAuto && Boolean(t.loadedPaper));
  const matching = matchingTrays(caps, row.options.paper);
  const manualTray = caps.trays.find((t) => !t.isAuto && !t.loadedPaper);
  const selectedTray = row.options.tray
    ? caps.trays.find((t) => t.key === row.options.tray)
    : undefined;

  if (
    selectedTray &&
    !selectedTray.isAuto &&
    selectedTray.loadedPaper &&
    selectedTray.loadedPaper !== row.options.paper
  ) {
    if (matching.length > 0) {
      const targetTray = matching[0]!;
      actions.push({
        label: `切到${targetTray.name}`,
        run: () => {
          row.options.tray = targetTray.key;
          showToast(`已切换到 ${targetTray.name}`, "success");
        },
      });
    } else if (manualTray) {
      actions.push({
        label: `改用${manualTray.name}`,
        run: () => {
          row.options.tray = manualTray.key;
          showToast(`已切换到 ${manualTray.name}`, "success");
        },
      });
    }
    if (STANDARD_PAPERS.has(selectedTray.loadedPaper as PrintPaperSize)) {
      const targetPaper = selectedTray.loadedPaper as PrintPaperSize;
      actions.push({
        label: `切回 ${targetPaper}`,
        run: () => {
          selectPrintPaper(row.options, targetPaper);
          showToast(`已改回 ${targetPaper} 纸张`, "success");
        },
      });
    }
    return actions;
  }

  if (
    (!selectedTray || selectedTray.isAuto) &&
    loadedTrays.length > 0 &&
    matching.length === 0
  ) {
    if (manualTray) {
      actions.push({
        label: `改用${manualTray.name}`,
        run: () => {
          row.options.tray = manualTray.key;
          showToast(`已切换到 ${manualTray.name}`, "success");
        },
      });
    }
    const fallbackPaper = loadedTrays.find((t) =>
      STANDARD_PAPERS.has(t.loadedPaper as PrintPaperSize),
    )?.loadedPaper as PrintPaperSize | undefined;
    if (fallbackPaper) {
      actions.push({
        label: `切回 ${fallbackPaper}`,
        run: () => {
          selectPrintPaper(row.options, fallbackPaper);
          showToast(`已改回 ${fallbackPaper} 纸张`, "success");
        },
      });
    }
  }
  return actions;
}

const activeWarning = computed<{
  text: string;
  actions: WarnAction[];
} | null>(() => {
  const current = activeRow.value;
  if (!current) return null;
  const currentHint = hintFor(current);
  if (currentHint?.level === "warn") {
    return {
      text: isBatch.value ? `${current.file.name}：${currentHint.text}` : currentHint.text,
      actions: buildQuickActions(current),
    };
  }
  if (isBatch.value) {
    for (const row of files.value) {
      if (row.file.id === current.file.id) continue;
      const h = hintFor(row);
      if (h?.level === "warn") {
        return {
          text: `${row.file.name}：${h.text}`,
          actions: [
            {
              label: "查看该文件",
              run: () => {
                activeFileId.value = row.file.id;
                showToast(`已定位到「${row.file.name}」`, "info");
              },
            },
          ],
        };
      }
    }
  }
  return null;
});

function rowHasWarn(row: PrintRow) {
  return hintFor(row)?.level === "warn";
}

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
  const report = (cause: unknown) => { if (!unmounted) error.value = printError(cause); };
  void receive().catch(report).finally(() => { initialLoading.value = false; });
  void window.localPreview.getSettings().then(apply).catch(report);
  try {
    printers.value = await window.localPreview.printers();
    if (unmounted) return;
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
    const before = files.value.length;
    const selected = await window.localPreview.selectPrintPdfs();
    const result = add(selected);
    reportAdded(selected, result);
    if (files.value.length > before) {
      activeFileId.value = files.value[before]!.file.id;
      if (files.value.length <= visibleCount.value) {
        await scrollQueueToBottom();
      }
    }
    error.value = "";
  } catch (e) {
    error.value = printError(e);
  }
}

function handleApplyAll() {
  if (!activeRow.value) return;
  applyAll(activeRow.value);
  appliedAllCount.value = files.value.length;
  appliedFlash.value = true;
  clearTimeout(applyBtnTimer);
  clearTimeout(applyFlashTimer);
  applyBtnTimer = setTimeout(() => {
    appliedAllCount.value = 0;
  }, 2200);
  applyFlashTimer = setTimeout(() => {
    appliedFlash.value = false;
  }, 650);
  showToast(
    `已将「${activeRow.value.file.name}」的打印设置应用到全部 ${files.value.length} 个文件`,
    "success",
  );
}

function handleMove(index: number, offset: number) {
  const row = files.value[index];
  if (!row) return;
  move(index, offset);
  movedFileId.value = row.file.id;
  clearTimeout(moveFlashTimer);
  moveFlashTimer = setTimeout(() => {
    movedFileId.value = "";
  }, 550);
}

async function handleStart() {
  if (capsLoading.value) return;
  const summary = await start();
  if (!summary || summary.total <= 1) return;
  if (summary.failed === 0 && summary.cancelled === 0 && summary.stopped === 0) {
    showToast(`批量打印已提交：${summary.submitted} 个文件`, "success");
    return;
  }
  const parts: string[] = [];
  if (summary.submitted) parts.push(`成功 ${summary.submitted}`);
  if (summary.failed) parts.push(`失败 ${summary.failed}`);
  if (summary.cancelled) parts.push(`取消 ${summary.cancelled}`);
  if (summary.stopped) parts.push(`未提交 ${summary.stopped}`);
  showToast(
    `批量打印结束：${parts.join("，")}`,
    summary.failed > 0 ? "warn" : "info",
  );
}

function handleStop() {
  stop.value = true;
  showToast("已请求停止，当前任务完成后将中止剩余打印", "warn");
}

const printGoTitle = computed(() => {
  if (!deviceName.value) return "未检测到可用打印机";
  if (capsLoading.value) return "正在检测打印机能力…";
  if (!selectedCount.value) return "请至少勾选一个待打印文件";
  return undefined;
});
</script>

<template>
  <div class="print-workspace">
    <section
      class="pdf-print-panel"
      role="dialog"
      aria-label="PDF 打印"
      @dragover.prevent
      @drop.prevent.stop="dropFiles"
    >
      <header class="print-top">
        <h2>打印设置</h2>
        <div class="print-top-actions">
          <button
            v-if="availableTabs"
            type="button"
            class="add-window-files icon-text-btn"
            :disabled="busy"
            title="添加打开打印设置时同一窗口中的其他可打印文件"
            @click="addWindowFiles"
          >
            <svg
              class="btn-icon"
              :class="{ 'is-spinning': capsLoading }"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              aria-hidden="true"
            >
              <path d="M8 3.5v9M3.5 8h9" stroke-linecap="round" />
            </svg>
            <span>添加其他标签</span>
          </button>
          <button
            type="button"
            class="icon-text-btn"
            title="并排查看"
            @click="arrange"
          >
            <svg
              class="btn-icon"
              :class="{ 'is-spinning': capsLoading }"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
              aria-hidden="true"
            >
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
            <svg
              class="btn-icon"
              :class="{ 'is-spinning': capsLoading }"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
              aria-hidden="true"
            >
              <path d="M4 6V2h8v4M4 12H3a1 1 0 0 1-1-1V7h12v4a1 1 0 0 1-1 1h-1M4 10h8v4H4z" />
            </svg>
            <span>系统打印机</span>
          </button>
        </div>
      </header>

      <div class="print-printer-bar">
        <div class="printer-select-row">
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
          <button
            type="button"
            class="icon-only-btn refresh-capabilities"
            :disabled="busy || !deviceName || capsLoading"
            title="重新检测打印机纸盒与能力"
            aria-label="重新检测打印机能力"
            @click="loadCapabilities(deviceName, true)"
          >
            <svg
              class="btn-icon"
              :class="{ 'is-spinning': capsLoading }"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              aria-hidden="true"
            >
              <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5" />
              <path d="M13.5 2.5v3h-3" />
            </svg>
            <span class="sr-only">刷新打印机能力</span>
          </button>
        </div>
        <p v-if="deviceName" class="printer-subline">{{ printerSubline }}</p>
      </div>

      <p v-if="!printersLoading && !printers.length" class="print-empty-warn">
        未找到打印机。可在 Windows 中添加，或使用「导出为 PDF」类虚拟打印机。
      </p>

      <div v-if="activeWarning" class="paper-hint warn" role="status">
        <svg
          class="warn-icon"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          aria-hidden="true"
        >
          <path d="M8 2L1.5 13.5h13L8 2z" stroke-linejoin="round" />
          <path d="M8 6.5v3.5M8 12h.01" stroke-linecap="round" />
        </svg>
        <span class="paper-hint-text">{{ activeWarning.text }}</span>
        <div v-if="activeWarning.actions.length" class="warn-actions">
          <button
            v-for="action in activeWarning.actions"
            :key="action.label"
            type="button"
            class="warn-action"
            :disabled="busy"
            @click="action.run"
          >
            {{ action.label }}
          </button>
        </div>
      </div>

      <main class="print-main">
        <div v-if="initialLoading && !files.length" class="print-dropzone" role="status">正在加载打印列表…</div>
        <div v-else-if="!files.length" class="print-dropzone">
          <p>拖入文件，或</p>
          <button type="button" class="primary" @click="choose">添加文件</button>
        </div>

        <div v-else class="print-workspace-grid" :class="{ 'is-batch': isBatch }">
          <aside
            v-if="isBatch"
            class="print-batch-sidebar"
            aria-label="待打印文件列表"
          >
            <div class="print-queue-head">
              <span class="print-queue-count">待打印（{{ files.length }}）</span>
              <button
                type="button"
                class="print-queue-link"
                :disabled="busy"
                @click="toggleSelectAll"
              >
                {{ allSelected ? "取消全选" : "全选" }}
              </button>
            </div>
            <ol ref="queueListEl" class="print-files" @scroll.passive="extendRows">
              <li
                v-for="(row, index) in visibleRows"
                :key="row.file.id"
                class="print-file-card"
                :class="{
                  active: row.file.id === activeRow?.file.id,
                  'is-applied-flash': appliedFlash && row.file.id !== activeRow?.file.id,
                  'is-moved-flash': movedFileId === row.file.id,
                }"
                @click="activeFileId = row.file.id"
              >
                <input
                  v-model="row.selected"
                  type="checkbox"
                  class="print-selected"
                  :disabled="busy"
                  :aria-label="'打印 ' + row.file.name"
                  @click.stop
                />
                <div class="queue-item-meta">
                  <div class="queue-item-name-row">
                    <span class="print-filename" :title="row.file.name">{{
                      row.file.name
                    }}</span>
                    <span
                      v-if="rowHasWarn(row)"
                      class="queue-warn-dot"
                      title="存在纸张或纸盒提示"
                    ></span>
                  </div>
                  <div class="queue-item-sub">
                    {{ row.options.paper }} · {{ row.options.copies }} 份
                  </div>
                  <div
                    v-if="row.status && row.status !== '等待'"
                    class="print-status"
                    :class="row.statusKind"
                    :title="row.status"
                  >
                    {{ row.status }}
                  </div>
                </div>
                <div class="queue-item-actions" @click.stop>
                  <button
                    type="button"
                    class="icon-only-btn queue-act-btn"
                    :disabled="busy || index === 0"
                    title="上移"
                    aria-label="上移"
                    @click="handleMove(index, -1)"
                  >
                    <svg
                      class="btn-icon"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.6"
                      aria-hidden="true"
                    >
                      <path d="M3 10l5-5 5 5" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    class="icon-only-btn queue-act-btn"
                    :disabled="busy || index === files.length - 1"
                    title="下移"
                    aria-label="下移"
                    @click="handleMove(index, 1)"
                  >
                    <svg
                      class="btn-icon"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.6"
                      aria-hidden="true"
                    >
                      <path d="M3 6l5 5 5-5" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    class="icon-only-btn queue-act-btn"
                    :disabled="busy"
                    title="移除"
                    aria-label="移除"
                    @click="removeFile(index)"
                  >
                    <svg
                      class="btn-icon"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.5"
                      aria-hidden="true"
                    >
                      <path d="M4 4l8 8M12 4l-8 8" stroke-linecap="round" />
                    </svg>
                    <span class="sr-only">移除</span>
                  </button>
                </div>
              </li>
            </ol>
            <div class="print-queue-foot">
              <button
                type="button"
                class="apply-print-all"
                :class="{ 'is-applied': appliedAllCount > 0 }"
                :disabled="busy"
                @click="handleApplyAll"
              >
                {{
                  appliedAllCount > 0
                    ? `✓ 已应用到全部（${appliedAllCount}）`
                    : "当前设置应用到全部"
                }}
              </button>
            </div>
          </aside>

          <div v-if="activeRow" class="print-detail-pane">
            <div class="print-preview-card">
              <button
                type="button"
                class="preview-print-file"
                :title="'打开预览：' + activeRow.file.name"
                @click="preview(activeRow.file)"
              >
                <span class="preview-file-name">{{ activeRow.file.name }}</span>
                <svg
                  class="btn-icon preview-open-icon"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                  aria-hidden="true"
                >
                  <path
                    d="M9.5 2.5H13.5V6.5M13.5 2.5L7 9M12.5 9.5V13a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5h3.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </button>
              <PaperPreview
                :key="activeRow.file.id"
                class="print-paper-preview"
                :file="activeRow.file"
                :options="activeRow.options"
              />
            </div>

            <div class="print-options-pane">
              <PrintOptions
                v-model:more-open="moreOpen"
                :model-value="activeRow.options"
                :busy="busy"
                :tray-loading="printersLoading || capsLoading || !deviceName"
                :adjusted="constrained.get(activeRow.file.id)"
                :trays="availableTrays"
                :hide-tray="isVirtualPrinter"
                :auto-matched-tray-name="autoMatchedTrayName"
                :supports-color="capabilities.color"
                :supports-duplex="capabilities.duplex"
                @feedback="showToast"
              />
            </div>
          </div>
        </div>
      </main>

      <p v-if="error" class="print-global-error" role="alert">{{ error }}</p>

      <footer class="print-footer">
        <div class="print-foot-left">
          <button
            type="button"
            class="print-add-file"
            :disabled="busy"
            @click="choose"
          >
            + 添加文件
          </button>
          <span v-if="batchProgress" class="print-foot-note">
            批量进度 {{ batchProgress }}
          </span>
          <span
            v-else-if="!isBatch && activeRow && activeRow.status && activeRow.status !== '等待'"
            class="print-status"
            :class="activeRow.statusKind"
          >
            {{ activeRow.status }}
          </span>
        </div>

        <button v-if="busy" type="button" :disabled="stop" @click="handleStop">
          {{ stop ? "将停止" : "停止后续任务" }}
        </button>
        <button
          v-else
          type="button"
          class="primary print-go"
          :title="printGoTitle"
          :disabled="!selectedCount || !deviceName || capsLoading"
          @click="handleStart"
        >
          {{ isBatch ? `打印所选（${selectedCount}）` : "打印" }}
        </button>
      </footer>

      <TransitionGroup
        name="print-toast-list"
        tag="div"
        class="print-toast-stack"
        aria-live="polite"
      >
        <div
          v-for="item in toasts"
          :key="item.id"
          class="print-toast"
          :class="item.tone"
          role="status"
        >
          <svg
            v-if="item.tone === 'success'"
            class="print-toast-icon"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path d="M3.2 8.4l3.1 3.1 6.5-6.8" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <svg
            v-else-if="item.tone === 'warn'"
            class="print-toast-icon"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <path d="M8 2.2L1.6 13.5h12.8L8 2.2z" stroke-linejoin="round" />
            <path d="M8 6.5v3.4M8 11.9h.01" stroke-linecap="round" />
          </svg>
          <svg
            v-else
            class="print-toast-icon"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <circle cx="8" cy="8" r="6" />
            <path d="M8 7.3v3.5M8 5.1h.01" stroke-linecap="round" />
          </svg>
          <span class="print-toast-text">{{ item.text }}</span>
          <button
            type="button"
            class="print-toast-close"
            aria-label="关闭提示"
            title="关闭"
            @click="dismissToast(item.id)"
          >
            <svg
              class="print-toast-close-icon"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke-linecap="round" />
            </svg>
          </button>
        </div>
      </TransitionGroup>
    </section>
  </div>
</template>
