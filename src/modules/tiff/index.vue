<script setup lang="ts">
import "./styles/index.css";
import { previewError } from "@shared/previewError";
import { usePreviewTask, previewFrame } from "@/composables/usePreviewTask";
import { fitScale } from "@/utils/fit";
import { createSafeResizeObserver } from "@/utils/safeResizeObserver";
import { useContinuousPages } from "@/composables/useContinuousPages";
import PageNavigation from "@/components/preview/PageNavigation.vue";
import ToolButton from "@/components/ui/ToolButton.vue";
import type { PreviewProps } from "@/modules/types";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { decodeTiffPage, parseTiffDocument, type TiffDocument } from "./core/decoder";

const props = defineProps<PreviewProps>();
const task = usePreviewTask();
const emit = defineEmits<{
  ready: [];
  error: [message: string];
  "update:zoom": [value: number];
}>();

const viewport = ref<HTMLElement>();
const host = ref<HTMLElement>();
const count = ref(0);
const rotate = ref<0 | 90 | 180 | 270>(0);
const firstDimensions = ref("");

let tiffDoc: TiffDocument | undefined;
let pageElements: HTMLElement[] = [];
const renderedPages = new Set<number>();
const renderingPages = new Map<number, Promise<void>>();
let intersectObserver: IntersectionObserver | undefined;
let resizeObserver: ResizeObserver | undefined;
let disposed = false;

const { current, sync, jump: jumpPages } = useContinuousPages(
  viewport,
  () => pageElements,
);

const pageSummary = computed(() => {
  if (!count.value) return "";
  return firstDimensions.value
    ? `共 ${count.value} 页 · ${firstDimensions.value}`
    : `共 ${count.value} 页`;
});

function pageDimensions(index: number) {
  const dir = tiffDoc?.pages[index];
  const rawW = Math.max(1, dir?.width ?? 100);
  const rawH = Math.max(1, dir?.height ?? 100);
  return rotate.value === 90 || rotate.value === 270
    ? { rawW, rawH, visualW: rawH, visualH: rawW }
    : { rawW, rawH, visualW: rawW, visualH: rawH };
}

function computePageScale(index: number): number {
  if (!viewport.value?.clientWidth) return 1;
  const { visualW, visualH } = pageDimensions(index);
  return (
    fitScale(
      visualW,
      visualH,
      viewport.value.clientWidth - 48,
      viewport.value.clientHeight - 48,
      props.fitMode || "original",
      Math.min(
        (viewport.value.clientWidth - 48) / visualW,
        (viewport.value.clientHeight - 48) / visualH,
      ),
    ) *
    props.zoom
  ) / 100;
}

function applyFitToPage(el: HTMLElement, index: number) {
  const { rawW, rawH, visualW, visualH } = pageDimensions(index);
  const scale = computePageScale(index);
  const outerW = visualW * scale;
  const outerH = visualH * scale;
  el.style.width = `${outerW}px`;
  el.style.height = `${outerH}px`;

  const canvas = el.querySelector<HTMLCanvasElement>("canvas");
  if (canvas) {
    canvas.style.width = `${rawW}px`;
    canvas.style.height = `${rawH}px`;
    const deg = rotate.value;
    canvas.style.transform =
      deg === 0
        ? `scale(${scale})`
        : deg === 90
          ? `translate(${outerW}px, 0) rotate(90deg) scale(${scale})`
          : deg === 180
            ? `translate(${outerW}px, ${outerH}px) rotate(180deg) scale(${scale})`
            : `translate(0, ${outerH}px) rotate(270deg) scale(${scale})`;
    canvas.style.transformOrigin = "top left";
  }
}

function fit() {
  for (let i = 0; i < pageElements.length; i++) {
    applyFitToPage(pageElements[i]!, i);
  }
}

function renderPage(index: number): Promise<void> {
  if (disposed || !tiffDoc || renderedPages.has(index)) return Promise.resolve();
  const pending = renderingPages.get(index);
  if (pending) return pending;

  const job = (async () => {
    const decoded = await decodeTiffPage(tiffDoc!, index);
    if (disposed) return;
    const holder = pageElements[index];
    if (!holder) return;
    const canvas = document.createElement("canvas");
    canvas.className = "tiff-canvas";
    canvas.width = decoded.width;
    canvas.height = decoded.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建画布上下文。");
    const imageData = ctx.createImageData(decoded.width, decoded.height);
    imageData.data.set(decoded.rgba);
    ctx.putImageData(imageData, 0, 0);

    holder.classList.remove("tiff-page-placeholder");
    holder.replaceChildren(canvas);
    renderedPages.add(index);
    applyFitToPage(holder, index);
  })().catch((err) => {
    if (!disposed) emit("error", previewError(err, "TIFF 图像"));
  });

  renderingPages.set(index, job);
  void job.finally(() => {
    if (renderingPages.get(index) === job) renderingPages.delete(index);
  });
  return job;
}

function setupIntersectObserver() {
  intersectObserver?.disconnect();
  intersectObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const idx = Number((entry.target as HTMLElement).dataset.page);
        if (Number.isFinite(idx)) void renderPage(idx);
      }
    },
    { root: viewport.value, rootMargin: "420px" },
  );
  for (const el of pageElements) intersectObserver.observe(el);
}

async function jump(value: number) {
  const idx = Math.max(0, Math.min(pageElements.length, Math.floor(value) || 1) - 1);
  await Promise.all([
    renderPage(idx),
    idx > 0 ? renderPage(idx - 1) : Promise.resolve(),
    idx < pageElements.length - 1 ? renderPage(idx + 1) : Promise.resolve(),
  ]);
  await nextTick();
  if (!disposed) jumpPages(value);
}

async function cycleRotate() {
  const page = current.value;
  rotate.value = ((rotate.value + 90) % 360) as 0 | 90 | 180 | 270;
  fit();
  await nextTick();
  if (!disposed) jumpPages(page);
}

onMounted(async () => {
  try {
    tiffDoc = parseTiffDocument(props.file.bytes);
    if (disposed) return;
    count.value = tiffDoc.pages.length;
    const p0 = tiffDoc.pages[0];
    if (p0) firstDimensions.value = `${p0.width} × ${p0.height}`;

    task.report("rendering");
    await previewFrame(task.signal);
    if (disposed) return;

    const root = host.value!;
    root.replaceChildren();
    pageElements = [];
    for (let i = 0; i < count.value; i++) {
      const holder = document.createElement("div");
      holder.className = "tiff-page tiff-page-placeholder preview-content";
      holder.dataset.page = String(i);
      root.append(holder);
      pageElements.push(holder);
      applyFitToPage(holder, i);
    }

    await renderPage(0);
    if (disposed) return;
    setupIntersectObserver();
    resizeObserver = createSafeResizeObserver(fit);
    resizeObserver.observe(viewport.value!);
    fit();
    emit("ready");
  } catch (err) {
    if (!disposed && !task.signal.aborted) {
      emit("error", previewError(err, "TIFF 图像"));
    }
  }
});

watch(() => props.zoom, fit);
watch(
  () => props.fitMode,
  async () => {
    const page = current.value;
    fit();
    await nextTick();
    if (!disposed) jumpPages(page);
  },
);

onBeforeUnmount(() => {
  disposed = true;
  intersectObserver?.disconnect();
  resizeObserver?.disconnect();
  for (const el of pageElements) {
    const canvas = el.querySelector("canvas");
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
  pageElements = [];
  renderedPages.clear();
  renderingPages.clear();
  tiffDoc = undefined;
  host.value?.replaceChildren();
});
</script>

<template>
  <section class="tiff-pane">
    <Teleport :to="`[data-file-id='${file.id}'] .file-details`" defer>
      <span v-if="pageSummary" class="tiff-page-summary">{{ pageSummary }}</span>
    </Teleport>

    <Teleport :to="`[data-file-id='${file.id}'] .module-tools`" defer>
      <span class="tiff-tools filebar-inline"><span class="preview-tool-group">
        <ToolButton
          class="tiff-rotate"
          icon="rotate"
          :title="'旋转（当前 ' + rotate + '°）'"
          :disabled="!count"
          @click="cycleRotate"
        />
      </span></span>
    </Teleport>

    <div ref="viewport" class="tiff-scroll" @scroll.passive="sync">
      <div ref="host" class="tiff-host"></div>
    </div>

    <PageNavigation
      :current="current"
      :total="count"
      label="TIFF 页码"
      @jump="jump"
    />
  </section>
</template>
