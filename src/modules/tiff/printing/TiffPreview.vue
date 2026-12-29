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
import { decodeTiffPage, parseTiffDocument, type DecodedTiffPage, type TiffDocument } from "../core/decoder";

const props = defineProps<{ file: PreviewFile; options: PdfPrintOptions }>();
const host = ref<HTMLElement>();
const error = ref("");
const pageCount = ref(0);
const sheetIndex = ref(0);
const loaded = ref(false);

let disposed = false;
let loadRevision = 0;
let lifetime = new AbortController();
let doc: TiffDocument | undefined;
const decodedCache = new Map<number, DecodedTiffPage>();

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

async function renderCurrentSheet() {
  const root = host.value;
  if (disposed || !root || !loaded.value || !doc) return;
  const rev = loadRevision;
  root.replaceChildren();

  const plan = sheetPlan.value;
  if (!plan.length) {
    const empty = document.createElement("span");
    empty.className = "docx-preview-empty";
    empty.textContent = pageCount.value ? "无匹配页码" : "空白图像";
    root.append(empty);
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

  root.style.gridTemplateColumns = `repeat(${grid.cols}, ${cellW}px)`;
  root.style.gridTemplateRows = `repeat(${grid.rows}, ${cellH}px)`;
  root.style.gap = `${gapPx}px`;

  for (let slot = 0; slot < grid.cols * grid.rows; slot++) {
    const cell = document.createElement("div");
    cell.className = "docx-preview-cell";
    const pageNum = pages[slot];
    if (pageNum !== undefined) {
      let decoded = decodedCache.get(pageNum - 1);
      if (!decoded) {
        decoded = await decodeTiffPage(doc, pageNum - 1);
        if (disposed || rev !== loadRevision) return;
        decodedCache.set(pageNum - 1, decoded);
      }
      const canvas = document.createElement("canvas");
      canvas.width = decoded.width;
      canvas.height = decoded.height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const imgData = ctx.createImageData(decoded.width, decoded.height);
        imgData.data.set(decoded.rgba);
        ctx.putImageData(imgData, 0, 0);
      }
      canvas.style.maxWidth = "100%";
      canvas.style.maxHeight = "100%";
      canvas.style.objectFit = "contain";
      canvas.style.display = "block";
      cell.append(canvas);
    }
    root.append(cell);
  }
}

function stepSheet(delta: number) {
  if (!sheetCount.value) return;
  sheetIndex.value = Math.max(0, Math.min(sheetCount.value - 1, sheetIndex.value + delta));
}

function cleanupDocument() {
  lifetime.abort();
  lifetime = new AbortController();
  doc = undefined;
  decodedCache.clear();
  pageCount.value = 0;
  loaded.value = false;
  host.value?.replaceChildren();
}

async function loadTiff() {
  const rev = ++loadRevision;
  cleanupDocument();
  error.value = "";
  const signal = lifetime.signal;
  try {
    const full = await window.localPreview.loadPreview(toRaw(props.file));
    if (disposed || rev !== loadRevision || signal.aborted) return;
    if (full.error || !full.bytes?.byteLength) {
      throw new Error(full.error || "无法读取 TIFF 图像。");
    }
    doc = parseTiffDocument(full.bytes);
    if (disposed || rev !== loadRevision || signal.aborted) return;
    pageCount.value = doc.pages.length;
    loaded.value = true;
    await renderCurrentSheet();
  } catch (e) {
    if (!disposed && rev === loadRevision && !signal.aborted) {
      error.value = e instanceof Error ? e.message : String(e);
    }
  }
}

watch(() => props.file.id, () => void loadTiff());
watch(
  () => [props.options.range, props.options.pageOrder, props.options.pagesPerSheet],
  () => {
    sheetIndex.value = 0;
    void renderCurrentSheet();
  },
);
watch(
  () => [sheetIndex.value, props.options.paper, props.options.landscape],
  () => void renderCurrentSheet(),
);

onMounted(() => void loadTiff());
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
      <div ref="host" class="docx-preview-host" style="display:grid;width:100%;height:100%;background:white"></div>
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
