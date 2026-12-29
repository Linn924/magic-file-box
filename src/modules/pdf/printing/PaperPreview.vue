<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, toRaw } from "vue";
import { acquireCachedPdf, releaseDoc } from "../core/docCache";
import type { RenderTask } from "pdfjs-dist";
import { pdfWork } from "../core/workQueue";
import { availablePdfPixels, allocatePdfCanvas, releasePdfCanvas } from '../core/canvasPool';
import type { PreviewFile } from "@shared/contracts";
import {
  paperSize,
  selectedPages,
  applyPageOrder,
  sheetGroups,
  nupGrid,
  type PdfPrintOptions,
} from "@shared/printing";
import { pdfRasterPlan } from './rasterPlan';

const props = defineProps<{ file: PreviewFile; options: PdfPrintOptions }>();
/** Coalesce obsolete draws per row; shared queue limits expanded rows. */
let drawChain: Promise<void> = Promise.resolve();
const canvas = ref<HTMLCanvasElement>();
const error = ref("");
const pageCount = ref(0);
const sheetIndex = ref(0);
const sheetCount = ref(0);
let disposed = false;
let releaseLease: (() => void) | undefined;
let task: RenderTask | undefined;
let revision = 0;
let leasePromise: ReturnType<typeof acquireCachedPdf> | undefined;
const lifetime = new AbortController();
const readToken = crypto.randomUUID();
let drawing = new AbortController();

const paper = computed(() => paperSize(props.options));
const nup = computed(() => props.options.pagesPerSheet || 1);
const label = computed(() => {
  const base = `${props.options.paper} ${props.options.landscape ? "横向" : "纵向"} · ${Math.round(paper.value.width)} × ${Math.round(paper.value.height)} mm${pageCount.value > 0 ? ` · ${pageCount.value} 页` : ""}`;
  return nup.value > 1 && sheetCount.value > 0
    ? `${base} · 共 ${sheetCount.value} 张（${nup.value}合1）`
    : base;
});

function stepSheet(delta: number) {
  if (!sheetCount.value) return;
  sheetIndex.value = Math.max(0, Math.min(sheetCount.value - 1, sheetIndex.value + delta));
}

function draw() {
  drawing.abort();
  drawing = new AbortController();
  const signal = drawing.signal;
  const token = ++revision;
  task?.cancel();
  drawChain = drawChain
    .then(() => (token === revision && !disposed ? drawNow(token, signal) : undefined))
    .catch(() => {});
  return drawChain;
}

async function drawNow(token: number, signal: AbortSignal) {
  if (!canvas.value) return;
  error.value = "";
  try {
    if (!leasePromise) {
      leasePromise = (async () => {
        const source = await window.localPreview.loadPreview(toRaw(props.file), readToken);
        lifetime.signal.throwIfAborted();
        if (source.error) throw Error(source.error);
        return acquireCachedPdf(
          props.file.id,
          source.bytes,
          { password: source.view?.pdfPassword || props.file.view?.pdfPassword },
          lifetime.signal,
          source.source,
          (cause) => {
            if (!disposed) error.value = cause.message;
          },
        );
      })()
        .then((lease) => {
          if (disposed) lease.release();
          else releaseLease = lease.release;
          return lease;
        })
        .catch((err) => {
          leasePromise = undefined;
          throw err;
        });
    }
    const { doc: pdf } = await leasePromise;
    if (disposed || token !== revision) return;
    pageCount.value = pdf.numPages;

    const ranged = selectedPages(props.options.range || "", pdf.numPages);
    const ordered = applyPageOrder(ranged, props.options.pageOrder || "forward");
    const sheets = sheetGroups(ordered, nup.value);
    sheetCount.value = sheets.length;
    if (!sheets.length) {
      sheetIndex.value = 0;
      const c = canvas.value;
      c.width = 1;
      c.height = 1;
      c.style.width = "1px";
      c.style.height = "1px";
      return;
    }
    if (sheetIndex.value >= sheets.length) sheetIndex.value = sheets.length - 1;
    if (sheetIndex.value < 0) sheetIndex.value = 0;
    const currentPages = sheets[sheetIndex.value]!;

    await pdfWork(4, async () => {
      if (disposed || token !== revision || !canvas.value) return;
      const c = canvas.value;
      const pixels = availablePdfPixels(c);
      if (pixels < 4) return;
      const dpr = Math.min(2, devicePixelRatio);

      if (nup.value === 1) {
        const pageNum = currentPages[0] || 1;
        const page = await pdf.getPage(pageNum);
        if (disposed || token !== revision) return;
        const original = page.getViewport({ scale: 1 });
        let raster = pdfRasterPlan(original, paper.value, props.options.scale || "fit", 0.55 * 25.4 * dpr);
        if (raster.width * raster.height > pixels) {
          raster = pdfRasterPlan(
            original,
            paper.value,
            props.options.scale || "fit",
            0.55 * 25.4 * dpr * Math.sqrt(pixels / (raster.width * raster.height)),
          );
        }
        const viewport = page.getViewport({ scale: raster.scale });
        if (!allocatePdfCanvas(c, raster.width, raster.height)) return;
        c.style.width = raster.widthMm * 0.55 + "px";
        c.style.height = raster.heightMm * 0.55 + "px";
        task = page.render({ canvas: c, viewport, transform: raster.transform });
        await task.promise;
        return;
      }

      let sheetW = Math.max(20, Math.round(paper.value.width * 0.55 * dpr));
      let sheetH = Math.max(20, Math.round(paper.value.height * 0.55 * dpr));
      if (sheetW * sheetH > pixels) {
        const factor = Math.sqrt(pixels / (sheetW * sheetH));
        sheetW = Math.max(20, Math.floor(sheetW * factor));
        sheetH = Math.max(20, Math.floor(sheetH * factor));
      }
      if (!allocatePdfCanvas(c, sheetW, sheetH)) return;
      c.style.width = paper.value.width * 0.55 + "px";
      c.style.height = paper.value.height * 0.55 + "px";

      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, sheetW, sheetH);

      const grid = nupGrid(nup.value, props.options.landscape);
      const pxPerMm = sheetW / paper.value.width;
      const gapX = grid.cols > 1 ? Math.min(4 * pxPerMm, Math.max(0, (sheetW - grid.cols * 8) / (grid.cols - 1))) : 0;
      const gapY = grid.rows > 1 ? Math.min(4 * pxPerMm, Math.max(0, (sheetH - grid.rows * 8) / (grid.rows - 1))) : 0;
      const cellW = Math.max(8, (sheetW - gapX * (grid.cols - 1)) / grid.cols);
      const cellH = Math.max(8, (sheetH - gapY * (grid.rows - 1)) / grid.rows);

      for (let slot = 0; slot < currentPages.length; slot++) {
        if (disposed || token !== revision) return;
        const page = await pdf.getPage(currentPages[slot]!);
        if (disposed || token !== revision) return;
        const original = page.getViewport({ scale: 1 });
        const scale = Math.min(cellW / (original.width || 1), cellH / (original.height || 1));
        const renderW = Math.max(1, Math.round(original.width * scale));
        const renderH = Math.max(1, Math.round(original.height * scale));
        const offscreen = document.createElement("canvas");
        offscreen.width = renderW;
        offscreen.height = renderH;
        try {
          const viewport = page.getViewport({ scale });
          task = page.render({ canvas: offscreen, viewport });
          await task.promise;
          if (disposed || token !== revision) return;
          const col = slot % grid.cols;
          const row = Math.floor(slot / grid.cols);
          const cellLeft = col * (cellW + gapX);
          const cellTop = row * (cellH + gapY);
          const drawX = cellLeft + (cellW - renderW) / 2;
          const drawY = cellTop + (cellH - renderH) / 2;
          ctx.drawImage(offscreen, drawX, drawY, renderW, renderH);
        } finally {
          offscreen.width = 0;
          offscreen.height = 0;
        }
      }
    }, signal);
  } catch (e) {
    if (
      !disposed &&
      token === revision &&
      !["RenderingCancelledException", "AbortError"].includes(
        (e as { name?: string })?.name || "",
      )
    ) {
      error.value = e instanceof Error ? e.message : String(e);
    }
  }
}

watch(
  () => [
    props.options.range,
    props.options.pageOrder,
    props.options.pagesPerSheet,
  ],
  () => {
    sheetIndex.value = 0;
    void draw();
  },
);

watch(
  () => [
    props.options.paper,
    props.options.landscape,
    props.options.scale,
    sheetIndex.value,
  ],
  () => void draw(),
);

onMounted(() => void draw());
onBeforeUnmount(() => {
  disposed = true;
  lifetime.abort();
  void window.localPreview.cancelPreviewLoad(readToken).catch(() => {});
  drawing.abort();
  revision++;
  task?.cancel();
  releaseLease?.();
  releaseDoc(props.file.id);
  if (canvas.value) releasePdfCanvas(canvas.value);
});
</script>
<template>
  <div class="paper-layout-preview" :title="label">
    <div
      class="paper-sheet"
      :class="{ mono: !props.options.color }"
      :style="{
        width: paper.width * 0.55 + 'px',
        height: paper.height * 0.55 + 'px',
      }"
    >
      <canvas ref="canvas"></canvas>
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
