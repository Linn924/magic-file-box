<script setup lang="ts">
import "./styles/index.css";
import { previewError } from '@shared/previewError';
import { usePreviewTask, previewFrame } from '@/composables/usePreviewTask';
import { fitScale } from "@/utils/fit";
import { createSafeResizeObserver } from "@/utils/safeResizeObserver";
import { computed, onMounted, onBeforeUnmount, ref, watch, nextTick } from "vue";
import type { PreviewProps } from "@/modules/types";
import { openSlides, type SlidesRenderer } from "./core/renderer";
import { searchSlides, type SlideMeta, type SlideSearchHit } from "./core/meta";
import { snapshotSlide } from "./core/snapshot";
import PageNavigation from "@/components/preview/PageNavigation.vue";
import ToolButton from "@/components/ui/ToolButton.vue";
import PreviewPanel from "@/components/preview/PreviewPanel.vue";
import { useContinuousPages } from "@/composables/useContinuousPages";

const props = defineProps<PreviewProps>();
const task = usePreviewTask();
const emit = defineEmits<{
  ready: [];
  error: [message: string];
  "update:zoom": [value: number];
}>();

const pane = ref<HTMLElement>(),
  viewport = ref<HTMLElement>(),
  host = ref<HTMLElement>(),
  sidebar = ref<HTMLElement>(),
  searchInput = ref<HTMLInputElement>();

const count = ref(0);
const showNav = ref(false);
const showSearch = ref(false);
const query = ref("");
const matchCase = ref(false);
const searchIndex = ref(-1);
const searching = ref(false);
const slidesMeta = ref<SlideMeta[]>([]);
const slideWidth = ref(960);
const slideHeight = ref(540);

let renderer: SlidesRenderer | undefined,
  resizeObserver: ResizeObserver | undefined,
  thumbResizeObserver: ResizeObserver | undefined,
  intersectObserver: IntersectionObserver | undefined,
  thumbObserver: IntersectionObserver | undefined,
  metaPromise: Promise<SlideMeta[]> | undefined,
  searchTimer: ReturnType<typeof setTimeout> | undefined,
  searchRevision = 0,
  disposed = false;
let stage: HTMLElement;
let shadow: ShadowRoot;
/** 所有页面 div（占位或已渲染），顺序与幻灯片一致 */
let pageElements: HTMLElement[] = [];
/** 左侧缩略图宿主节点 */
const thumbHosts = new Map<number, HTMLElement>();
const renderedThumbs = new Set<number>();
/** 记录已完成 render+snapshot 的页码（0-based） */
const rendered = new Set<number>();
/** 正在进行的懒渲染任务（0-based index → Promise） */
const rendering = new Map<number, Promise<void>>();
let renderQueue = Promise.resolve();
let jumpRevision = 0;

const { current, sync, jump: jumpPages } = useContinuousPages(
  viewport,
  () => pageElements,
);

const searchHits = ref<SlideSearchHit[]>([]);

const activeHit = computed(() =>
  searchIndex.value >= 0 && searchIndex.value < searchHits.value.length
    ? searchHits.value[searchIndex.value]
    : undefined,
);

const thumbAspectRatio = computed(() =>
  slideWidth.value > 0 && slideHeight.value > 0
    ? `${slideWidth.value} / ${slideHeight.value}`
    : "16 / 9",
);

async function ensureSlidesMeta(): Promise<SlideMeta[]> {
  if (!renderer || disposed) return [];
  if (slidesMeta.value.length) return slidesMeta.value;
  if (!metaPromise) {
    metaPromise = renderer
      .getSlidesMeta()
      .then((list) => {
        if (!disposed) slidesMeta.value = list;
        return list;
      })
      .catch(() => []);
  }
  return metaPromise;
}

/** 计算当前缩放比例 */
function computeScale(): number {
  if (!renderer || !viewport.value?.clientWidth) return 1;
  return (
    fitScale(
      renderer.width,
      renderer.height,
      viewport.value.clientWidth - 48,
      viewport.value.clientHeight - 48,
      props.fitMode || "original",
      Math.min(
        (viewport.value.clientWidth - 48) / renderer.width,
        (viewport.value.clientHeight - 48) / renderer.height,
      ),
    ) *
    props.zoom
  ) / 100;
}

function applyFitToPage(el: HTMLElement, scale: number) {
  if (!renderer) return;
  el.style.width = renderer.width * scale + "px";
  el.style.height = renderer.height * scale + "px";
  // 已渲染页有真实内容（firstElementChild 是克隆体）
  const body = el.firstElementChild as HTMLElement | null;
  if (body) {
    body.style.width = renderer.width + "px";
    body.style.height = renderer.height + "px";
    body.style.transform = `scale(${scale})`;
    body.style.transformOrigin = "top left";
  }
  // 占位页：只设外框尺寸，内部为空
}

function fit() {
  const scale = computeScale();
  for (const el of pageElements) applyFitToPage(el, scale);
}

function cloneThumbContent(index: number) {
  if (!renderer || disposed || renderedThumbs.has(index)) return;
  const page = pageElements[index];
  const sourceBody = page?.firstElementChild as HTMLElement | null;
  const thumbHost = thumbHosts.get(index);
  if (!sourceBody || !thumbHost || !thumbHost.isConnected) return;

  const boxWidth = thumbHost.getBoundingClientRect().width || thumbHost.clientWidth || 164;
  const scale = boxWidth / Math.max(1, renderer.width);
  const thumbRoot = thumbHost.shadowRoot ?? thumbHost.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent =
    "*{box-sizing:border-box}a{pointer-events:none}" +
    ":host{display:block;width:100%;height:100%;overflow:hidden;position:relative;background:#fff}" +
    ".thumb-wrap{position:absolute;left:0;top:0;transform-origin:top left;pointer-events:none}";

  const wrap = document.createElement("div");
  wrap.className = "thumb-wrap";
  wrap.style.width = renderer.width + "px";
  wrap.style.height = renderer.height + "px";
  wrap.style.transform = `scale(${scale})`;

  const clone = sourceBody.cloneNode(true) as HTMLElement;
  clone.style.transform = "";
  clone.style.transformOrigin = "";
  clone.style.width = renderer.width + "px";
  clone.style.height = renderer.height + "px";

  const srcCanvases = sourceBody.querySelectorAll("canvas");
  clone.querySelectorAll("canvas").forEach((canvas, k) => {
    const src = srcCanvases[k];
    if (!src) return;
    canvas.width = src.width;
    canvas.height = src.height;
    canvas.getContext("2d")?.drawImage(src, 0, 0);
  });

  wrap.append(clone);
  thumbRoot.replaceChildren(style, wrap);
  renderedThumbs.add(index);
}

/** 懒渲染指定页（0-based），幂等：已渲染直接返回 */
function lazyRender(index: number): Promise<void> {
  if (rendered.has(index)) {
    if (showNav.value) cloneThumbContent(index);
    return Promise.resolve();
  }
  const existing = rendering.get(index);
  if (existing) return existing;

  const renderTask = renderQueue
    .then(async () => {
      if (disposed || !renderer) return;
      await renderer.render(index);
      if (disposed) return;
      const placeholder = pageElements[index];
      if (!placeholder) return;
      const copy = snapshotSlide(stage, index);
      // 清空占位内容并替换为真实快照
      placeholder.replaceChildren(copy);
      rendered.add(index);
      // 应用当前缩放
      applyFitToPage(placeholder, computeScale());
      if (showNav.value) cloneThumbContent(index);
    })
    .catch((error) => {
      if (!disposed) emit("error", previewError(error, "演示文稿"));
    });
  renderQueue = renderTask;
  void renderTask
    .finally(() => {
      if (rendering.get(index) === renderTask) rendering.delete(index);
    })
    .catch(() => {});

  rendering.set(index, renderTask);
  return renderTask;
}

/** 设置 IntersectionObserver，进入视口时触发懒渲染 */
function setupIntersectObserver() {
  intersectObserver?.disconnect();
  intersectObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const idx = Number((entry.target as HTMLElement).dataset.page);
        if (Number.isFinite(idx)) void lazyRender(idx);
      }
    },
    { root: viewport.value, rootMargin: "400px" },
  );
  for (const el of pageElements) intersectObserver.observe(el);
}

function updateThumbScales() {
  if (!renderer || disposed || !showNav.value) return;
  for (const idx of renderedThumbs) {
    const thumbHost = thumbHosts.get(idx);
    const wrap = thumbHost?.shadowRoot?.querySelector<HTMLElement>(".thumb-wrap");
    if (!thumbHost || !wrap) continue;
    const boxWidth = thumbHost.getBoundingClientRect().width || thumbHost.clientWidth || 164;
    const scale = boxWidth / Math.max(1, renderer.width);
    wrap.style.transform = `scale(${scale})`;
  }
}

function setupThumbObserver() {
  thumbObserver?.disconnect();
  thumbResizeObserver?.disconnect();
  if (!showNav.value || !sidebar.value) return;
  thumbObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const idx = Number((entry.target as HTMLElement).dataset.thumbPage);
        if (!Number.isFinite(idx)) continue;
        if (rendered.has(idx)) cloneThumbContent(idx);
        else void lazyRender(idx);
      }
    },
    { root: sidebar.value, rootMargin: "240px" },
  );
  for (const el of thumbHosts.values()) thumbObserver.observe(el);
  thumbResizeObserver = createSafeResizeObserver(updateThumbScales);
  thumbResizeObserver.observe(sidebar.value);
}

function setThumbHost(index: number, el: unknown) {
  if (el instanceof HTMLElement) {
    thumbHosts.set(index, el);
    if (showNav.value && rendered.has(index)) {
      cloneThumbContent(index);
    }
    if (thumbObserver) thumbObserver.observe(el);
  } else {
    const prev = thumbHosts.get(index);
    if (prev && thumbObserver) thumbObserver.unobserve(prev);
    thumbHosts.delete(index);
    renderedThumbs.delete(index);
  }
}

/** 跳转到指定页（1-based），确保目标页已渲染后再滚动 */
async function jump(value: number) {
  const request = ++jumpRevision;
  const index = Math.max(
    0,
    Math.min(pageElements.length, Math.floor(value) || 1) - 1,
  );
  // 强制渲染目标页（及相邻页），让滚动后画面不为空
  await Promise.all([
    lazyRender(index),
    index > 0 ? lazyRender(index - 1) : Promise.resolve(),
    index < pageElements.length - 1
      ? lazyRender(index + 1)
      : Promise.resolve(),
  ]);
  if (!disposed && request === jumpRevision) jumpPages(value);
}

async function toggleNav() {
  const page = current.value;
  showNav.value = !showNav.value;
  await nextTick();
  if (disposed) return;
  fit();
  jumpPages(page);
  if (showNav.value) {
    setupThumbObserver();
    sidebar.value
      ?.querySelector<HTMLElement>(".ppt-thumb-item.is-active")
      ?.scrollIntoView({ block: "nearest" });
  } else {
    thumbObserver?.disconnect();
    thumbObserver = undefined;
    thumbResizeObserver?.disconnect();
    thumbResizeObserver = undefined;
  }
}

async function focusSearchHit(hit: SlideSearchHit) {
  await jump(hit.slideIndex + 1);
}

function findNext(direction = 1) {
  if (!searchHits.value.length || searching.value) return;
  searchIndex.value =
    (searchIndex.value + direction + searchHits.value.length) %
    searchHits.value.length;
  const hit = searchHits.value[searchIndex.value];
  if (hit) void focusSearchHit(hit);
}

async function runSearch() {
  const term = query.value;
  const currentRev = ++searchRevision;
  if (!term.trim()) {
    searchHits.value = [];
    searchIndex.value = -1;
    searching.value = false;
    return;
  }
  searching.value = true;
  const metas = await ensureSlidesMeta();
  if (disposed || currentRev !== searchRevision) return;
  const hits = searchSlides(metas, term, matchCase.value);
  searchHits.value = hits;
  searchIndex.value = hits.length ? 0 : -1;
  searching.value = false;
  if (hits.length) void focusSearchHit(hits[0]);
}

function scheduleSearch() {
  clearTimeout(searchTimer);
  if (!query.value.trim()) {
    searchRevision++;
    searchHits.value = [];
    searchIndex.value = -1;
    searching.value = false;
    return;
  }
  searching.value = true;
  searchTimer = setTimeout(() => {
    void runSearch();
  }, 100);
}

function searchKey(event: KeyboardEvent) {
  if (!event.isComposing) {
    event.preventDefault();
    findNext(event.shiftKey ? -1 : 1);
  }
}

function toggleCase() {
  matchCase.value = !matchCase.value;
  if (query.value.trim()) void runSearch();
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

watch([query], scheduleSearch, { flush: "sync" });
watch(showSearch, async (open) => {
  if (open) {
    void ensureSlidesMeta();
    await nextTick();
    if (!disposed) searchInput.value?.focus({ preventScroll: true });
    if (query.value.trim() && !searchHits.value.length) void runSearch();
  }
});

watch(current, () => {
  if (showNav.value) {
    sidebar.value
      ?.querySelector<HTMLElement>(".ppt-thumb-item.is-active")
      ?.scrollIntoView({ block: "nearest" });
  }
});

onMounted(async () => {
  window.addEventListener("keydown", onKeyDown);
  try {
    shadow = host.value!.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent =
      "*{box-sizing:border-box;scrollbar-width:none}::-webkit-scrollbar{display:none}a{pointer-events:none}" +
      ".slide-page{position:relative;margin:0 auto 24px;background:white;overflow:hidden;box-shadow:0 3px 18px #0002}" +
      ".slide-placeholder{background:var(--stage,#dce2ea);border-radius:4px}" +
      ".render-stage{position:absolute;left:-100000px;top:0;visibility:hidden}";
    shadow.append(style);
    stage = document.createElement("div");
    stage.className = "render-stage";
    shadow.append(stage);

    renderer = await openSlides(props.file.bytes, props.file.ext, stage);
    if (disposed) {
      renderer.dispose();
      return;
    }
    count.value = renderer.count;
    slideWidth.value = renderer.width;
    slideHeight.value = renderer.height;
    const scale = computeScale();
    task.report("rendering");
    await previewFrame(task.signal);
    if (disposed) return;

    // 渲染第 1 页（index 0），让用户立即看到内容
    await renderer.render(0);
    if (disposed) return;

    for (let i = 0; i < count.value; i++) {
      const page = document.createElement("div");
      page.dataset.page = String(i);

      if (i === 0) {
        // 第 1 页：已渲染，插入真实快照
        page.className = "slide-page preview-content";
        const copy = snapshotSlide(stage, 0);
        page.append(copy);
        rendered.add(0);
      } else {
        // 其余页：骨架占位，等待 IntersectionObserver 触发
        page.className = "slide-page slide-placeholder preview-content";
      }

      shadow.insertBefore(page, stage);
      pageElements.push(page);
      applyFitToPage(page, scale);
    }

    setupIntersectObserver();

    resizeObserver = createSafeResizeObserver(fit);
    resizeObserver.observe(viewport.value!);
    fit();
    emit("ready");
  } catch (e) {
    if (!disposed && !task.signal.aborted)
      emit("error", previewError(e, "演示文稿"));
  }
});

watch(() => props.zoom, fit);
watch(
  () => props.fitMode,
  async () => {
    const page = current.value;
    fit();
    await nextTick();
    jumpPages(page);
  },
);
onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(searchTimer);
  window.removeEventListener("keydown", onKeyDown);
  intersectObserver?.disconnect();
  thumbObserver?.disconnect();
  thumbResizeObserver?.disconnect();
  resizeObserver?.disconnect();
  renderer?.dispose();
  pageElements = [];
  thumbHosts.clear();
  renderedThumbs.clear();
  rendered.clear();
  rendering.clear();
  host.value?.shadowRoot?.replaceChildren();
});
</script>
<template>
  <section ref="pane" class="presentation-pane">
    <Teleport :to="`[data-file-id='${file.id}'] .module-tools`" defer>
      <span class="ppt-tools filebar-inline">
        <span class="preview-tool-group" data-ppt-group="reading">
          <ToolButton class="ppt-nav-toggle" icon="navigation" title="显示 / 隐藏幻灯片缩略图" :pressed="showNav" :disabled="!count" @click="toggleNav" />
          <ToolButton class="ppt-search-toggle" icon="search" title="查找幻灯片内容（Ctrl+F）" :pressed="showSearch" :disabled="!count" :aria-expanded="showSearch" aria-haspopup="dialog" @click="showSearch = !showSearch" />
        </span>
      </span>
    </Teleport>
    <PreviewPanel
      v-model:open="showSearch"
      title="查找幻灯片内容"
      :target="`[data-file-id='${file.id}'] .floating-tools`"
      trigger=".ppt-search-toggle"
      close-label="关闭幻灯片搜索"
    >
      <div class="ppt-search-bar" role="search">
        <div class="query-primary">
          <input
            ref="searchInput"
            v-model="query"
            class="ppt-search-input"
            aria-label="搜索幻灯片内容"
            placeholder="搜索幻灯片文字"
            @keydown.enter="searchKey"
          />
          <ToolButton class="ppt-search-case" icon="case" title="区分大小写" :pressed="matchCase" @click="toggleCase" />
          <ToolButton icon="clear" title="清除搜索" :disabled="!query" @click="query = ''" />
        </div>
        <div class="query-results">
          <span class="ppt-search-count" aria-live="polite">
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
          <ToolButton class="ppt-find-previous" icon="up" title="上一处匹配（Shift+Enter）" :disabled="!searchHits.length || searching" @click="findNext(-1)" />
          <ToolButton class="ppt-find-next" icon="down" title="下一处匹配（Enter）" :disabled="!searchHits.length || searching" @click="findNext(1)" />
        </div>
        <p v-if="activeHit" class="ppt-search-snippet">
          第 {{ activeHit.slideIndex + 1 }} 页：{{ activeHit.snippet }}
        </p>
      </div>
    </PreviewPanel>
    <div class="ppt-body">
      <aside v-if="showNav" ref="sidebar" class="ppt-sidebar" aria-label="幻灯片缩略图">
        <button
          v-for="n in count"
          :key="n"
          type="button"
          class="ppt-thumb-item"
          :class="{ 'is-active': current === n }"
          :aria-current="current === n ? 'page' : undefined"
          @click="jump(n)"
        >
          <span class="ppt-thumb-meta">
            <span class="ppt-thumb-num">{{ n }}</span>
          </span>
          <span class="ppt-thumb-frame" :style="{ aspectRatio: thumbAspectRatio }">
            <span :ref="(el) => setThumbHost(n - 1, el)" :data-thumb-page="n - 1" class="ppt-thumb-stage"></span>
          </span>
        </button>
      </aside>
      <div class="ppt-main">
        <div ref="viewport" class="slide-scroll" @scroll.passive="sync">
          <div ref="host" class="slide-host"></div>
        </div>
      </div>
    </div>
    <PageNavigation
      :current="current"
      :total="count"
      label="幻灯片"
      @jump="jump"
    />
  </section>
</template>
