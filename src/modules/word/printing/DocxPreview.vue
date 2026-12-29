<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRaw, watch } from "vue";
import {
  applyPageOrder,
  nupGrid,
  paperSize,
  selectedPages,
  sheetGroups,
  type PdfPrintOptions,
} from "@shared/printing";
import type { PreviewFile } from "@shared/files";

const props = defineProps<{ file: PreviewFile; options: PdfPrintOptions }>();
const host = ref<HTMLElement>();
const error = ref("");
const pageCount = ref(0);
const sheetIndex = ref(0);
const loaded = ref(false);

let disposed = false;
let loadRevision = 0;
let lifetime = new AbortController();
let readToken = crypto.randomUUID();

let shadow: ShadowRoot | undefined;
let measureBox: HTMLElement | undefined;
let previewBox: HTMLElement | undefined;
let cachedSections: HTMLElement[] = [];
let cachedSizes: Array<{ width: number; height: number }> = [];

const paper = computed(() => paperSize(props.options));
const nup = computed(() => props.options.pagesPerSheet || 1);

const sheetPlan = computed(() => {
  if (!pageCount.value) return [] as number[][];
  try {
    const ranged = selectedPages(props.options.range || "", pageCount.value);
    const ordered = applyPageOrder(ranged, props.options.pageOrder || "forward");
    return sheetGroups(ordered, nup.value);
  } catch {
    return [] as number[][];
  }
});

const sheetCount = computed(() => sheetPlan.value.length);

const label = computed(() => {
  const base = `${props.options.paper} ${props.options.landscape ? "横向" : "纵向"} · ${Math.round(paper.value.width)} × ${Math.round(paper.value.height)} mm`;
  if (!pageCount.value) return base;
  if (nup.value > 1 && sheetCount.value > 0) {
    return `${base} · ${pageCount.value} 页 · 共 ${sheetCount.value} 张（${nup.value}合1）`;
  }
  return `${base} · ${pageCount.value} 页`;
});

function renderCurrentSheet() {
  if (disposed || !previewBox || !loaded.value) return;
  previewBox.replaceChildren();

  const plan = sheetPlan.value;
  if (!plan.length) {
    const empty = document.createElement("span");
    empty.className = "docx-preview-empty";
    empty.textContent = pageCount.value ? "无匹配页码" : "空白文档";
    previewBox.append(empty);
    return;
  }

  const idx = Math.max(0, Math.min(plan.length - 1, sheetIndex.value));
  const pages = plan[idx]!;
  const sheetW = paper.value.width * 0.55;
  const sheetH = paper.value.height * 0.55;
  const grid = nupGrid(nup.value, props.options.landscape);
  const gapPx = nup.value > 1 ? 4 : 0;
  const cellW = (sheetW - gapPx * (grid.cols - 1)) / grid.cols;
  const cellH = (sheetH - gapPx * (grid.rows - 1)) / grid.rows;

  previewBox.style.gridTemplateColumns = `repeat(${grid.cols}, ${cellW}px)`;
  previewBox.style.gridTemplateRows = `repeat(${grid.rows}, ${cellH}px)`;
  previewBox.style.gap = `${gapPx}px`;

  for (let slot = 0; slot < grid.cols * grid.rows; slot++) {
    const cell = document.createElement("div");
    cell.className = "docx-preview-cell";
    const pageNum = pages[slot];
    if (pageNum !== undefined) {
      const src = cachedSections[pageNum - 1];
      const sz = cachedSizes[pageNum - 1];
      if (src && sz && sz.width > 0 && sz.height > 0) {
        const scale = Math.min(cellW / sz.width, cellH / sz.height);
        const frame = document.createElement("div");
        frame.className = "docx-preview-frame";
        frame.style.width = `${sz.width * scale}px`;
        frame.style.height = `${sz.height * scale}px`;
        const clone = src.cloneNode(true) as HTMLElement;
        clone.style.margin = "0";
        clone.style.boxShadow = "none";
        clone.style.background = "white";
        clone.style.transform = `scale(${scale})`;
        clone.style.transformOrigin = "top left";
        frame.append(clone);
        cell.append(frame);
      }
    }
    previewBox.append(cell);
  }
}

function stepSheet(delta: number) {
  if (!sheetCount.value) return;
  sheetIndex.value = Math.max(0, Math.min(sheetCount.value - 1, sheetIndex.value + delta));
}

function cleanupDocument() {
  lifetime.abort();
  void window.localPreview.cancelPreviewLoad(readToken).catch(() => {});
  cachedSections = [];
  cachedSizes = [];
  pageCount.value = 0;
  loaded.value = false;
  if (shadow) shadow.replaceChildren();
  measureBox = undefined;
  previewBox = undefined;
}

async function loadDocx() {
  const rev = ++loadRevision;
  cleanupDocument();
  error.value = "";
  sheetIndex.value = 0;
  lifetime = new AbortController();
  readToken = crypto.randomUUID();
  const signal = lifetime.signal;

  try {
    const source = await window.localPreview.loadPreview(toRaw(props.file), readToken);
    if (disposed || rev !== loadRevision || signal.aborted) return;
    if (source.error) throw Error(source.error);

    if (!host.value) return;
    if (!shadow) shadow = host.value.attachShadow({ mode: "open" });

    const baseStyle = document.createElement("style");
    baseStyle.textContent =
      `.docx-measure{position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none}` +
      `.docx-preview-grid{display:grid;width:100%;height:100%;align-items:center;justify-items:center;overflow:hidden}` +
      `.docx-preview-cell{width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden}` +
      `.docx-preview-frame{overflow:hidden;flex-shrink:0;background:white}` +
      `.docx-preview-empty{font-size:11px;color:#64748b}`;
    shadow.append(baseStyle);

    measureBox = document.createElement("div");
    measureBox.className = "docx-measure";
    previewBox = document.createElement("div");
    previewBox.className = "docx-preview-grid";
    shadow.append(measureBox, previewBox);

    const { renderAsync } = await import("docx-preview");
    if (disposed || rev !== loadRevision || signal.aborted) return;
    await renderAsync(source.bytes, measureBox, measureBox, {
      useBase64URL: true,
      renderAltChunks: false,
      inWrapper: false,
      hideWrapperOnPrint: true,
      breakPages: true,
      renderHeaders: true,
      renderFooters: true,
    });
    if (disposed || rev !== loadRevision || signal.aborted) return;

    cachedSections = Array.from(measureBox.querySelectorAll<HTMLElement>("section.docx"));
    cachedSizes = cachedSections.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        width: r.width > 10 ? r.width : (210 * 96) / 25.4,
        height: r.height > 10 ? r.height : (297 * 96) / 25.4,
      };
    });
    pageCount.value = cachedSections.length;
    loaded.value = true;
    renderCurrentSheet();
  } catch (e) {
    if (!disposed && rev === loadRevision && !signal.aborted) {
      error.value = e instanceof Error ? e.message : String(e);
    }
  }
}

watch(
  () => props.file.id,
  () => void loadDocx(),
);

watch(
  () => [props.options.range, props.options.pageOrder, props.options.pagesPerSheet],
  () => {
    sheetIndex.value = 0;
    renderCurrentSheet();
  },
);

watch(
  () => [sheetIndex.value, props.options.paper, props.options.landscape],
  () => renderCurrentSheet(),
);

onMounted(() => void loadDocx());
onBeforeUnmount(() => {
  disposed = true;
  cleanupDocument();
});
</script>
<template>
  <div class="paper-layout-preview" :title="label">
    <div
      class="paper-sheet docx-paper-preview"
      :class="{ mono: !props.options.color }"
      :style="{
        width: paper.width * 0.55 + 'px',
        height: paper.height * 0.55 + 'px',
      }"
    >
      <div ref="host" class="docx-preview-host"></div>
    </div>
    <div v-if="sheetCount > 1" class="paper-pager">
      <button
        type="button"
        class="paper-pager-btn"
        aria-label="上一张预览"
        :disabled="sheetIndex <= 0"
        @click="stepSheet(-1)"
      >
        ‹
      </button>
      <span class="paper-pager-text">{{ sheetIndex + 1 }} / {{ sheetCount }} 张</span>
      <button
        type="button"
        class="paper-pager-btn"
        aria-label="下一张预览"
        :disabled="sheetIndex >= sheetCount - 1"
        @click="stepSheet(1)"
      >
        ›
      </button>
    </div>
    <small v-if="error" class="paper-layout-error">{{ error }}</small>
    <small v-else class="paper-caption">{{ label }}</small>
  </div>
</template>
