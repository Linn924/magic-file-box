<script setup lang="ts">
import "./styles/index.css";
import { previewError } from "@shared/previewError";
import { usePreviewTask, previewFrame } from "@/composables/usePreviewTask";
import { fitScale } from "@/utils/fit";
import { createSafeResizeObserver } from "@/utils/safeResizeObserver";
import { useContinuousPages } from "@/composables/useContinuousPages";
import { usePreviewNotice } from "@/composables/usePreviewNotice";
import PageNavigation from "@/components/preview/PageNavigation.vue";
import ToolButton from "@/components/ui/ToolButton.vue";
import PreviewPanel from "@/components/preview/PreviewPanel.vue";
import type { PreviewProps } from "@/modules/types";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { parseOfdDocument, searchOfdPages, type OfdDocument, type OfdSearchHit } from "./core/parser";
import { renderOfdPageSvg } from "./core/svg";
import { mountOfdFonts, sanitizeOfdSvg, type MountedOfdFonts } from "./core/fonts";

const props = defineProps<PreviewProps>();
const task = usePreviewTask();
const emit = defineEmits<{
  ready: [];
  error: [message: string];
  "update:zoom": [value: number];
}>();

const pane = ref<HTMLElement>();
const viewport = ref<HTMLElement>();
const host = ref<HTMLElement>();
const searchInput = ref<HTMLInputElement>();

const count = ref(0);
const rotate = ref<0 | 90 | 180 | 270>(0);
const showSearch = ref(false);
const query = ref("");
const matchCase = ref(false);
const searchHits = ref<OfdSearchHit[]>([]);
const searchIndex = ref(-1);
const searching = ref(false);
const noticeMessage = ref("");

let ofdDoc: OfdDocument | undefined;
let mountedFonts: MountedOfdFonts | undefined;
let pageElements: HTMLElement[] = [];
const renderedPages = new Set<number>();
let intersectObserver: IntersectionObserver | undefined;
let resizeObserver: ResizeObserver | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;

const MM_TO_PX = 96 / 25.4;

usePreviewNotice("ofd-limits", noticeMessage);

const { current, sync, jump: jumpPages } = useContinuousPages(
  viewport,
  () => pageElements,
);

const activeHit = computed(() =>
  searchIndex.value >= 0 && searchIndex.value < searchHits.value.length
    ? searchHits.value[searchIndex.value]
    : undefined,
);

function pageBoxPx(index: number) {
  const box = ofdDoc?.pages[index]?.box ?? { x: 0, y: 0, w: 210, h: 297 };
  const rawW = Math.max(1, box.w * MM_TO_PX);
  const rawH = Math.max(1, box.h * MM_TO_PX);
  return rotate.value === 90 || rotate.value === 270
    ? { rawW, rawH, visualW: rawH, visualH: rawW }
    : { rawW, rawH, visualW: rawW, visualH: rawH };
}

function computePageScale(index: number): number {
  if (!viewport.value?.clientWidth) return 1;
  const { visualW, visualH } = pageBoxPx(index);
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
  const { rawW, rawH, visualW, visualH } = pageBoxPx(index);
  const scale = computePageScale(index);
  const outerW = visualW * scale;
  const outerH = visualH * scale;
  el.style.width = `${outerW}px`;
  el.style.height = `${outerH}px`;

  const inner = el.firstElementChild as HTMLElement | null;
  if (inner) {
    inner.style.width = `${rawW}px`;
    inner.style.height = `${rawH}px`;
    const deg = rotate.value;
    inner.style.transform =
      deg === 0
        ? `scale(${scale})`
        : deg === 90
          ? `translate(${outerW}px, 0) rotate(90deg) scale(${scale})`
          : deg === 180
            ? `translate(${outerW}px, ${outerH}px) rotate(180deg) scale(${scale})`
            : `translate(0, ${outerH}px) rotate(270deg) scale(${scale})`;
    inner.style.transformOrigin = "top left";
  }
}

function fit() {
  for (let i = 0; i < pageElements.length; i++) {
    applyFitToPage(pageElements[i]!, i);
  }
}

function renderPage(index: number) {
  if (disposed || !ofdDoc || renderedPages.has(index)) return;
  const holder = pageElements[index];
  if (!holder) return;
  const markup = renderOfdPageSvg(ofdDoc, index, mountedFonts?.aliases);
  const svg = sanitizeOfdSvg(markup);
  if (!svg) return;
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  const inner = document.createElement("div");
  inner.className = "ofd-page-inner";
  inner.append(svg);
  holder.classList.remove("ofd-page-placeholder");
  holder.replaceChildren(inner);
  renderedPages.add(index);
  applyFitToPage(holder, index);
}

function setupIntersectObserver() {
  intersectObserver?.disconnect();
  intersectObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const idx = Number((entry.target as HTMLElement).dataset.page);
        if (Number.isFinite(idx)) renderPage(idx);
      }
    },
    { root: viewport.value, rootMargin: "420px" },
  );
  for (const el of pageElements) intersectObserver.observe(el);
}

async function jump(value: number) {
  const idx = Math.max(0, Math.min(pageElements.length, Math.floor(value) || 1) - 1);
  renderPage(idx);
  if (idx > 0) renderPage(idx - 1);
  if (idx < pageElements.length - 1) renderPage(idx + 1);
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

function runSearch() {
  if (!ofdDoc || disposed) return;
  const term = query.value;
  if (!term.trim()) {
    searchHits.value = [];
    searchIndex.value = -1;
    searching.value = false;
    return;
  }
  const hits = searchOfdPages(ofdDoc, term, matchCase.value);
  searchHits.value = hits;
  searchIndex.value = hits.length ? 0 : -1;
  searching.value = false;
  if (hits.length) void jump(hits[0]!.pageIndex + 1);
}

function scheduleSearch() {
  clearTimeout(searchTimer);
  if (!query.value.trim()) {
    searchHits.value = [];
    searchIndex.value = -1;
    searching.value = false;
    return;
  }
  searching.value = true;
  searchTimer = setTimeout(runSearch, 100);
}

function findNext(direction = 1) {
  if (!searchHits.value.length || searching.value) return;
  searchIndex.value =
    (searchIndex.value + direction + searchHits.value.length) %
    searchHits.value.length;
  const hit = searchHits.value[searchIndex.value];
  if (hit) void jump(hit.pageIndex + 1);
}

function searchKey(event: KeyboardEvent) {
  if (!event.isComposing) {
    event.preventDefault();
    findNext(event.shiftKey ? -1 : 1);
  }
}

function toggleCase() {
  matchCase.value = !matchCase.value;
  if (query.value.trim()) runSearch();
}

function onKeyDown(event: KeyboardEvent) {
  if (
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === "f" &&
    count.value > 0 &&
    pane.value?.clientWidth
  ) {
    event.preventDefault();
    showSearch.value = true;
    void nextTick(() => searchInput.value?.focus({ preventScroll: true }));
  }
}

watch(query, scheduleSearch, { flush: "sync" });
watch(showSearch, async (open) => {
  if (open) {
    await nextTick();
    if (!disposed) searchInput.value?.focus({ preventScroll: true });
    if (query.value.trim() && !searchHits.value.length) runSearch();
  }
});

onMounted(async () => {
  window.addEventListener("keydown", onKeyDown);
  try {
    ofdDoc = await parseOfdDocument(props.file.bytes);
    if (disposed) return;
    if (!ofdDoc.pages.length) {
      throw new Error("OFD 文档中没有可显示的页面。");
    }

    const notices: string[] = [];
    if (ofdDoc.hasUnsupportedStamp) {
      notices.push("部分电子印章采用专有加密格式，暂不完整显示印章图像。");
    }
    if (ofdDoc.hasUnsupportedMedia) {
      notices.push("部分内嵌多媒体格式（如 JBIG2）暂不支持解码显示。");
    }
    noticeMessage.value = notices.join(" ");

    mountedFonts = mountOfdFonts(ofdDoc, document.head);
    count.value = ofdDoc.pages.length;
    task.report("rendering");
    await previewFrame(task.signal);
    if (disposed) return;

    const root = host.value!;
    root.replaceChildren();
    pageElements = [];
    for (let i = 0; i < count.value; i++) {
      const holder = document.createElement("div");
      holder.className = "ofd-page ofd-page-placeholder preview-content";
      holder.dataset.page = String(i);
      root.append(holder);
      pageElements.push(holder);
      applyFitToPage(holder, i);
    }

    renderPage(0);
    setupIntersectObserver();
    resizeObserver = createSafeResizeObserver(fit);
    resizeObserver.observe(viewport.value!);
    fit();
    emit("ready");
  } catch (err) {
    if (!disposed && !task.signal.aborted) {
      emit("error", previewError(err, "OFD 文档"));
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
  clearTimeout(searchTimer);
  window.removeEventListener("keydown", onKeyDown);
  intersectObserver?.disconnect();
  resizeObserver?.disconnect();
  mountedFonts?.dispose();
  pageElements = [];
  renderedPages.clear();
  host.value?.replaceChildren();
});
</script>

<template>
  <section ref="pane" class="ofd-pane">
    <Teleport :to="`[data-file-id='${file.id}'] .file-details`" defer>
      <span v-if="count" class="ofd-page-summary">共 {{ count }} 页</span>
    </Teleport>

    <Teleport :to="`[data-file-id='${file.id}'] .fit-tools`" defer>
      <ToolButton
        class="ofd-rotate"
        icon="rotate"
        :title="'旋转（当前 ' + rotate + '°）'"
        :disabled="!count"
        @click="cycleRotate"
      />
    </Teleport>

    <Teleport :to="`[data-file-id='${file.id}'] .module-tools`" defer>
      <span class="ofd-tools filebar-inline">
        <span class="preview-tool-group" data-ofd-group="query">
          <ToolButton
            class="ofd-search-toggle"
            icon="search"
            title="查找 OFD 文字（Ctrl+F）"
            :pressed="showSearch"
            :disabled="!count"
            :aria-expanded="showSearch"
            aria-haspopup="dialog"
            @click="showSearch = !showSearch"
          />
        </span>
      </span>
    </Teleport>

    <PreviewPanel
      v-model:open="showSearch"
      title="查找 OFD 内容"
      :target="`[data-file-id='${file.id}'] .floating-tools`"
      trigger=".ofd-search-toggle"
      close-label="关闭 OFD 搜索"
    >
      <div class="ofd-search-bar" role="search">
        <div class="query-primary">
          <input
            ref="searchInput"
            v-model="query"
            class="ofd-search-input"
            aria-label="搜索 OFD 内容"
            placeholder="搜索发票或公文文字"
            @keydown.enter="searchKey"
          />
          <ToolButton class="ofd-search-case" icon="case" title="区分大小写" :pressed="matchCase" @click="toggleCase" />
          <ToolButton icon="clear" title="清除搜索" :disabled="!query" @click="query = ''" />
        </div>
        <div class="query-results">
          <span class="ofd-search-count" aria-live="polite">
            {{
              searching
                ? "查找中…"
                : query.trim()
                  ? searchHits.length
                    ? `${searchIndex + 1} / ${searchHits.length} 处匹配`
                    : "0 处匹配"
                  : "输入内容开始查找"
            }}
          </span>
          <ToolButton class="ofd-find-previous" icon="up" title="上一处匹配（Shift+Enter）" :disabled="!searchHits.length || searching" @click="findNext(-1)" />
          <ToolButton class="ofd-find-next" icon="down" title="下一处匹配（Enter）" :disabled="!searchHits.length || searching" @click="findNext(1)" />
        </div>
        <p v-if="activeHit" class="ofd-search-snippet">
          第 {{ activeHit.pageIndex + 1 }} 页：{{ activeHit.snippet }}
        </p>
      </div>
    </PreviewPanel>

    <div ref="viewport" class="ofd-scroll" @scroll.passive="sync">
      <div ref="host" class="ofd-host"></div>
    </div>

    <PageNavigation
      :current="current"
      :total="count"
      label="OFD 页码"
      @jump="jump"
    />
  </section>
</template>
