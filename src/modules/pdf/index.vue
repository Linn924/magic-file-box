<script setup lang="ts">
import "./styles/index.css";
import { computed, nextTick, onBeforeUnmount, onMounted, inject, ref, watch } from "vue";
import type { PreviewProps } from "@/modules/types";
import { usePreview } from "./composables/usePreview";
import { usePdfSearch, type SearchHit } from "./composables/useSearch";
import PageNavigation from "@/components/preview/PageNavigation.vue";
import PdfSearch from "./components/PdfSearch.vue";
import ToolButton from '@/components/ui/ToolButton.vue';
import PdfNav from "./components/PdfNav.vue";
import {usePan} from './composables/usePan';
import { pageTextContent, mappedPdfText } from './core/textCache';
import { TextLayer } from 'pdfjs-dist';
import {resolvePdfDestination} from './core/destination';
import {usePreviewNotice} from '@/composables/usePreviewNotice';
import {createPdfSearchReader} from './core/searchSession';
const props = defineProps<PreviewProps>();
const navOpen = ref(false);
let searchNavigation:SearchHit|undefined;
function cancelSearchNavigation(){searchNavigation=undefined;}
function readingJump(page:number){cancelSearchNavigation();jump(page);}
function selectReadingPage(index:number){cancelSearchNavigation();focusPage(index);}
const emit = defineEmits<{
  ready: [];
  error: [message: string];
  "update:zoom": [value: number];
}>();
const {
  scroll,
  pages,
  current,
  sync,
  jump,
  jumpDestination,readingPosition,cancelDestination,
  dimensions,
  visiblePages,visibleRows,pageLayout,rowDimensions,focusPage,releasePageFocus,
  padTop,
  padBottom,
  pdf,
  needPassword,
  passwordError,
  unlock,
  rotate,
  layout,
  textGeometry,
  setRotate,
  allowPrint,
} = usePreview(props, emit,(allowed,password)=>publishPrintPermission?.(allowed,password),navOpen);
usePreviewNotice('pdf-print-permission',()=>allowPrint.value?'':'此文档不允许打印');
const search = usePdfSearch(pdf,signal=>createPdfSearchReader(props.file,signal));
const publishPrintPermission=inject<(allowed:boolean,password?:string)=>void>('pdf:set-print-permission');
watch(allowPrint,value=>publishPrintPermission?.(value),{immediate:true});
const searchOpen = ref(false);
watch(searchOpen, open => { if (!open) search.clear(); });
const passwordInput = ref("");
const {panning}=usePan(scroll);
let textGeometryRevision = 0;
let textController=new AbortController();
let textFrame=0;
let textDisposed=false;
const activeTextLayers = new Map<HTMLElement, TextLayer>();
function cycleRotate() {
  const next = (((rotate.value + 90) % 360) as 0 | 90 | 180 | 270);
  setRotate(next);
}
async function submitPassword() {
  await unlock(passwordInput.value);
  passwordInput.value = "";
}
const highlightPages = computed(() => {
  const set = new Set<number>();
  for (const h of search.hits.value) set.add(h.page - 1);
  return set;
});
const activeHit = computed(() => search.hits.value[search.active.value]);
watch(
  () => search.active.value,
  () => {
    const hit = activeHit.value;
    if (hit) {
      searchNavigation=hit;
      jump(hit.page);
      highlightActiveHit();
    } else clearHitMarks();
  },
);
watch(search.hits,()=>{if(!search.hits.value.length)clearHitMarks();else highlightActiveHit();});
async function runSearch() {
  await search.run();
}

function markPageHits(layer: HTMLElement, pageNumber: number) {
  layer.querySelectorAll(".pdf-hit").forEach((mark) => {
    mark.replaceWith(document.createTextNode(mark.textContent || ""));
  });
  layer.normalize();

  const pageHits = search.hits.value.filter((h) => h.page === pageNumber);
  if (!pageHits.length) return;
  const currentHit = activeHit.value;
  const spans = Array.from(layer.querySelectorAll<HTMLElement>("span"));

  for (const span of spans) {
    const text = span.textContent || "";
    const start = Number(span.dataset.textStart);
    const end = Number(span.dataset.textEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end) || !text) continue;

    const slices: Array<{ localStart: number; localEnd: number; active: boolean }> = [];
    for (const hit of pageHits) {
      const s = hit.charOffset;
      const e = hit.charOffset + hit.length;
      if (e <= start || s >= end) continue;
      const localStart = Math.max(0, s - start);
      const localEnd = Math.min(text.length, e - start);
      if (localEnd > localStart) {
        slices.push({ localStart, localEnd, active: hit === currentHit });
      }
    }
    if (!slices.length) continue;

    slices.sort((a, b) => a.localStart - b.localStart || a.localEnd - b.localEnd);
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const slice of slices) {
      const ls = Math.max(cursor, slice.localStart);
      if (ls >= slice.localEnd) continue;
      if (ls > cursor) fragment.append(document.createTextNode(text.slice(cursor, ls)));
      const mark = document.createElement("mark");
      mark.className = slice.active ? "pdf-hit is-active" : "pdf-hit";
      mark.textContent = text.slice(ls, slice.localEnd);
      fragment.append(mark);
      cursor = slice.localEnd;
    }
    if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)));
    span.replaceChildren(fragment);
  }
}

function clearHitMarks() {
  scroll.value?.querySelectorAll('.pdf-hit').forEach(mark=>mark.replaceWith(document.createTextNode(mark.textContent||'')));
  scroll.value?.querySelectorAll('.pdf-text-layer').forEach(layer=>layer.normalize());
  scroll.value?.querySelectorAll('.pdf-page.is-active-hit').forEach(page=>page.classList.remove('is-active-hit'));
}
function highlightActiveHit() {
  const hit = activeHit.value;
  if (!search.hits.value.length) {
    clearHitMarks();
    return;
  }
  void nextTick().then(() => {
    if (textDisposed || !search.hits.value.length) return;
    clearHitMarks();
    const layers = Array.from(
      scroll.value?.querySelectorAll<HTMLElement>('.pdf-text-layer[data-built="1"]') || [],
    );
    for (const layer of layers) {
      const pageEl = layer.closest<HTMLElement>(".pdf-page");
      const pageIdx = pageEl ? Number(pageEl.dataset.page) : NaN;
      if (!Number.isFinite(pageIdx)) continue;
      if (highlightPages.value.has(pageIdx)) {
        markPageHits(layer, pageIdx + 1);
      }
    }
    if (!hit) return;
    const pageEl = scroll.value?.querySelector<HTMLElement>(
      `.pdf-page[data-page="${hit.page - 1}"]`,
    );
    if (!pageEl) return;
    pageEl.classList.add("is-active-hit");
    const layer = pageEl.querySelector<HTMLElement>(".pdf-text-layer");
    if (layer?.dataset.built === "1") {
      const mark =
        layer.querySelector<HTMLElement>(".pdf-hit.is-active") ||
        layer.querySelector<HTMLElement>(".pdf-hit");
      if (mark && searchNavigation === hit) {
        searchNavigation = undefined;
        mark.scrollIntoView({ block: "center", behavior: "smooth" });
        return;
      }
    }
    if (searchNavigation === hit) pageEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
}

type PdfTextContent = Awaited<ReturnType<typeof pageTextContent>>;

function normalizeTextContentFonts(content: PdfTextContent): PdfTextContent {
  const mappedStyles: PdfTextContent["styles"] = {};
  for (const [key, style] of Object.entries(content.styles)) {
    const raw = (style.fontFamily || "").trim().toLowerCase();
    const mapped =
      raw === "sans-serif"
        ? 'Arial, Helvetica, "Microsoft YaHei", sans-serif'
        : raw === "serif"
          ? '"Times New Roman", Times, SimSun, serif'
          : raw === "monospace"
            ? '"Courier New", Courier, monospace'
            : style.fontFamily;
    mappedStyles[key] = { ...style, fontFamily: mapped };
  }
  return { ...content, styles: mappedStyles };
}

async function buildTextLayer(pageEl: HTMLElement, index: number) {
  const doc = pdf.value;
  if (!doc) return;
  const layer = pageEl.querySelector(".pdf-text-layer") as HTMLElement | null;
  if (!layer) return;
  const revision = String(textGeometryRevision);
  if (layer.dataset.geometry === revision &&
      (layer.dataset.built === "1" || layer.dataset.loading === revision)) return;
  layer.dataset.loading = revision;
  let annotHost = pageEl.querySelector<HTMLElement>(".pdf-annot-layer");
  if (!annotHost) {
    annotHost = document.createElement("div");
    annotHost.className = "pdf-annot-layer";
    annotHost.setAttribute("aria-hidden", "false");
    pageEl.append(annotHost);
  }
  annotHost.replaceChildren();
  try {
    const page = await doc.getPage(index + 1);
    if (!layer.isConnected || layer.dataset.loading !== revision || revision!==String(textGeometryRevision)) return;
    const content = await pageTextContent(doc, index + 1,1,textController.signal);
    if (!layer.isConnected || layer.dataset.loading !== revision || revision!==String(textGeometryRevision)) return;
    const cssW = pageEl.clientWidth || parseFloat(pageEl.style.width) || 1;
    const rotation = (page.rotate + rotate.value) % 360;
    const base = page.getViewport({ scale: 1, rotation });
    const viewport = page.getViewport({ scale: cssW / (base.width || 1), rotation });

    activeTextLayers.get(layer)?.cancel();
    activeTextLayers.delete(layer);
    layer.replaceChildren();
    layer.removeAttribute("data-main-rotation");
    layer.style.removeProperty("width");
    layer.style.removeProperty("height");
    layer.style.setProperty("--total-scale-factor", String(viewport.scale));

    const textLayer = new TextLayer({
      textContentSource: normalizeTextContentFonts(content),
      container: layer,
      viewport,
    });
    activeTextLayers.set(layer, textLayer);
    await textLayer.render();
    if (activeTextLayers.get(layer) === textLayer) {
      activeTextLayers.delete(layer);
    }
    if (textDisposed || !layer.isConnected || layer.dataset.loading !== revision || revision !== String(textGeometryRevision)) {
      textLayer.cancel();
      return;
    }

    const offsets = new Map(mappedPdfText(content).items.map((item) => [item.index, item]));
    let divIdx = 0;
    for (let itemIndex = 0; itemIndex < content.items.length; itemIndex++) {
      const item = content.items[itemIndex];
      if (!("str" in item)) continue;
      const div = textLayer.textDivs[divIdx++];
      if (!item.str || !div) continue;
      const offset = offsets.get(itemIndex);
      if (offset) {
        div.dataset.textStart = String(offset.start);
        div.dataset.textEnd = String(offset.end);
      }
    }
    for (const mc of Array.from(layer.querySelectorAll(".markedContent"))) {
      mc.replaceWith(...mc.childNodes);
    }
    for (const span of Array.from(layer.querySelectorAll("span"))) {
      if (!span.textContent) span.remove();
    }

    layer.dataset.built = "1";
    layer.dataset.geometry = revision;
    delete layer.dataset.loading;
    if (highlightPages.value.has(index)) {
      markPageHits(layer, index + 1);
      const hit = activeHit.value;
      if (hit && hit.page === index + 1 && searchNavigation === hit) {
        const mark =
          layer.querySelector<HTMLElement>(".pdf-hit.is-active") ||
          layer.querySelector<HTMLElement>(".pdf-hit");
        if (mark) {
          searchNavigation = undefined;
          mark.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      }
    }

    // Item 2: link annotations (GoTo / URI)
    try {
      const annotations = await page.getAnnotations();
      if (!layer.isConnected || layer.dataset.geometry !== revision || revision!==String(textGeometryRevision)) return;
      for (const ann of annotations) {
        if (!ann || !ann.rect) continue;
        const kind = (ann as { subtype?: string }).subtype || "";
        const url = (ann as { url?: string }).url;
        const dest = (ann as { dest?: unknown }).dest;
        const isLink =
          kind === "Link" || ann.subtype === undefined || url || dest;
        if (!isLink && !url && dest == null) continue;
        const rect = ann.rect as number[];
        const [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]);
        const [x2, y2] = viewport.convertToViewportPoint(rect[2], rect[3]);
        const left = Math.min(x1, x2);
        const top = Math.min(y1, y2);
        const width = Math.abs(x2 - x1);
        const height = Math.abs(y2 - y1);
        if (width < 2 || height < 2) continue;
        const a = document.createElement("a");
        a.style.left = left + "px";
        a.style.top = top + "px";
        a.style.width = width + "px";
        a.style.height = height + "px";
        if (url && /^https?:\/\//i.test(url)) {
          a.href = url;
          a.title = url;
          a.addEventListener("click", (e) => {
            e.preventDefault();
            void window.localPreview.openExternal(url).catch(() => {});
          });
        } else if (dest != null) {
          a.href = "#";
          a.title = "跳到文档内目标";
          a.addEventListener("click", (e) => {
            e.preventDefault();
            void (async () => {
              const target=await resolvePdfDestination(doc,dest);
              if(!textDisposed&&pdf.value===doc&&target)void jumpDestination(target);
            })();
          });
        } else {
          continue;
        }
        annotHost!.append(a);
      }
    } catch {
      /* annotations optional */
    }
  } catch {
    if(layer.dataset.loading === revision) {
      layer.dataset.built = "";
      delete layer.dataset.loading;
    }
  }
}

// Always build text layers when visible pages change or PDF loads (item 1)
async function syncVisibleText(revision: number) {
  await nextTick();
  if (textDisposed || revision !== textGeometryRevision) return;
  const elements = Array.from(scroll.value?.querySelectorAll<HTMLElement>(".pdf-page") || []);
  elements.sort((a,b)=>Math.abs(Number(a.dataset.page)+1-current.value)-Math.abs(Number(b.dataset.page)+1-current.value));
  for (const el of elements) {
    if (textDisposed || revision !== textGeometryRevision) return;
    await buildTextLayer(el, Number(el.dataset.page));
  }
  if (revision === textGeometryRevision) highlightActiveHit();
}
function scheduleText() {
  if(textFrame||textDisposed)return;
  textFrame=requestAnimationFrame(()=>{textFrame=0;void syncVisibleText(textGeometryRevision);});
}
watch([visiblePages, pdf], scheduleText);
watch(textGeometry, () => {
  for (const tl of activeTextLayers.values()) tl.cancel();
  activeTextLayers.clear();
  textController.abort();textController=new AbortController();
  textGeometryRevision++;
  scheduleText();
});
const activePdf=()=>!!scroll.value?.closest<HTMLElement>('.preview-tab')&&getComputedStyle(scroll.value.closest<HTMLElement>('.preview-tab')!).display!=='none';
const editable=(target:EventTarget|null)=>target instanceof HTMLElement&&!!target.closest('input,textarea,select,[contenteditable="true"]');
function onKeydown(event:KeyboardEvent){
  if(!activePdf()||editable(event.target)||event.altKey||event.metaKey)return;
  cancelSearchNavigation();
  if(event.target instanceof HTMLElement&&event.target.closest('.pdf-scroll')&&['ArrowDown','ArrowUp','ArrowLeft','ArrowRight',' '].includes(event.key))cancelDestination();
  let handled=true;
  if(event.key==='Home')jump(1);
  else if(event.key==='End')jump(pages.value.length);
  else if(event.key==='PageDown')jump(current.value+1);
  else if(event.key==='PageUp')jump(current.value-1);
  else if(event.ctrlKey&&['=','+','-','0'].includes(event.key))emit('update:zoom',event.key==='0'?100:Math.max(25,Math.min(400,props.zoom+(event.key==='-'?-10:10))));
  else if(!event.ctrlKey&&event.key.toLowerCase()==='r')setRotate(((rotate.value+(event.shiftKey?270:90))%360) as 0|90|180|270);
  else handled=false;
  if(handled){event.preventDefault();event.stopPropagation();}
}
function onWheel(event:WheelEvent){
  cancelSearchNavigation();
  if(!event.ctrlKey&&(event.deltaY!==0||event.deltaX!==0))releasePageFocus();
  if(!event.ctrlKey||event.deltaY===0)return;
  event.preventDefault();emit('update:zoom',Math.max(25,Math.min(400,props.zoom+(event.deltaY<0?10:-10))));
}
function handleOpenSearch(e: Event) {
  if ((e as CustomEvent<string>).detail !== props.file.id) return;
  searchOpen.value = true;
  void nextTick(()=>document.querySelector<HTMLInputElement>(`[data-file-id="${props.file.id}"] .pdf-search-input`)?.focus({preventScroll:true}));
}
onMounted(() => {
  window.addEventListener("pdf:open-search", handleOpenSearch);
  window.addEventListener('keydown',onKeydown,true);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown',onKeydown,true);
  textDisposed=true;textGeometryRevision++;textController.abort();cancelAnimationFrame(textFrame);
  for (const tl of activeTextLayers.values()) tl.cancel();
  activeTextLayers.clear();
  window.removeEventListener("pdf:open-search", handleOpenSearch);
});
</script>
<template>
  <section class="pdf-pane" aria-label="PDF 预览">
    <Teleport :to="`[data-file-id='${props.file.id}'] .fit-tools`" defer>
      <ToolButton class="pdf-rotate" icon="rotate" :title="'旋转（当前 '+rotate+'°）'" @click="cycleRotate" />
    </Teleport>
    <Teleport
      :to="`[data-file-id='${props.file.id}'] .module-tools`"
      defer
    >
      <span class="pdf-inline-tools" data-pdf-toolbar>
        <span class="preview-tool-group" data-pdf-group="reading">
          <ToolButton class="pdf-nav-toggle" icon="navigation" :pressed="navOpen" title="目录 / 缩略图" @click="navOpen=!navOpen" />
          <PdfSearch
            :target="`[data-file-id='${props.file.id}'] .floating-tools`"
            v-model:open="searchOpen"
            :query="search.query.value"
            :count="search.count.value"
            :active="search.active.value"
            :searching="search.searching.value"
            :error="search.error.value"
            :notice="search.notice.value"
            :case-sensitive="search.caseSensitive.value"
            @update:case-sensitive="v=>{search.caseSensitive.value=v;void runSearch()}"
            @update:query="(v) => (search.query.value = v)"
            @search="runSearch"
            @next="search.next()"
            @prev="search.prev()"
            @clear="search.clear()"
          />
        </span>
      </span>
    </Teleport>
    <form
      v-if="needPassword"
      class="pdf-password"
      @submit.prevent="submitPassword"
    >
      <strong>PDF 受密码保护</strong>
      <p v-if="passwordError" role="alert">{{ passwordError }}</p>
      <input
        v-model="passwordInput"
        type="password"
        aria-label="PDF 密码"
        placeholder="输入打开密码"
        autocomplete="off"
      />
      <button type="submit">解锁预览</button>
      <small>密码仅用于本次内存解密，不会写入设置或磁盘。</small>
    </form>
    <div v-else class="pdf-body">
      <PdfNav
        v-if="navOpen && pdf"
        :pdf="pdf"
        :current="current"
        :position="readingPosition"
        @jump="readingJump"
        @destination="target=>{cancelSearchNavigation();void jumpDestination(target)}"
      />
      <div
        ref="scroll"
        class="pdf-scroll"
        :data-layout="pageLayout"
        :class="{'is-panning':panning}"
        tabindex="0"
        @scroll.passive="sync"
        @pointerdown="cancelDestination();cancelSearchNavigation()"
        @wheel="onWheel"
      >
        <div v-if="padTop > 0" class="pdf-virtual-pad" :style="{ height: padTop + 'px' }" aria-hidden="true"></div>
        <div v-for="row in visibleRows" :key="row.pages.join('-')" class="pdf-row" role="group" :aria-label="row.pages.map(i=>'第 '+(i+1)+' 页').join('、')" :data-pages="row.pages.map(i=>i+1).join(',')" :style="rowDimensions(row)">
        <div
          v-for="index in row.pages"
          :key="index"
          class="pdf-page preview-content"
          :class="{
            'is-current-page':current===index+1,
            'has-hit': highlightPages.has(index),
            'is-active-hit': activeHit?.page === index + 1,
          }"
          :data-page="index"
          @pointerdown="selectReadingPage(index)"
          :style="dimensions(index)"
        >
          <canvas :aria-label="'PDF 第 ' + (index + 1) + ' 页'"></canvas>
          <div class="pdf-text-layer"></div>
        </div>
        </div>
        <div v-if="padBottom > 0" class="pdf-virtual-pad" :style="{ height: padBottom + 'px' }" aria-hidden="true"></div>
      </div>
    </div>
    <PageNavigation
      :current="current"
      :total="pages.length"
      label="PDF"
      @jump="readingJump"
    />
  </section>
</template>
