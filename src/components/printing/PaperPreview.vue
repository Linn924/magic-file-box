<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from "vue";
import {
  PRINTABLE_EXCEL_EXTS,
  PRINTABLE_IMAGE_EXTS,
  PRINTABLE_TIFF_EXTS,
  nupGrid,
  paperSize,
  type PdfPrintOptions,
} from "@shared/printing";
import type { PreviewFile } from "@shared/files";

const props = defineProps<{ file: PreviewFile; options: PdfPrintOptions }>();
const PdfPreview = defineAsyncComponent(() => import("@/modules/pdf/printing/PaperPreview.vue"));
const OfdPreview = defineAsyncComponent(() => import("@/modules/ofd/printing/OfdPreview.vue"));
const DocxPreview = defineAsyncComponent(() => import("@/modules/word/printing/DocxPreview.vue"));
const ImagePreview = defineAsyncComponent(() => import("@/modules/image/printing/PaperThumbnail.vue"));
const TiffPreview = defineAsyncComponent(() => import("@/modules/tiff/printing/TiffPreview.vue"));

const paper = computed(() => paperSize(props.options));
const nup = computed(() => props.options.pagesPerSheet || 1);
const grid = computed(() => nupGrid(nup.value, props.options.landscape));
const isImage = computed(() => PRINTABLE_IMAGE_EXTS.has(String(props.file.ext || "").toLowerCase()));
const isExcel = computed(() => PRINTABLE_EXCEL_EXTS.has(String(props.file.ext || "").toLowerCase()));
const isMarkdown = computed(
  () =>
    (String(props.file.ext || "").toLowerCase() === "md" ||
      props.file.view?.text?.language === "markdown") &&
    !props.file.view?.markdown?.source,
);
const formatLabel = computed(() => {
  if (isExcel.value) {
    return props.file.view?.excel?.sheet ? `工作表：${props.file.view.excel.sheet}` : "表格当前工作表";
  }
  if (isMarkdown.value) return "Markdown 排版稿";
  return "文本/代码文档";
});
const caption = computed(() => {
  const nupTag = nup.value > 1 ? ` · ${nup.value}合1` : "";
  return `${props.options.paper} ${props.options.landscape ? "横向" : "纵向"} · ${Math.round(paper.value.width)} × ${Math.round(paper.value.height)} mm · ${formatLabel.value}${nupTag}`;
});

const ready = ref(false);
let frame = 0;
onMounted(() => {
  // Leave a paint opportunity for the form before importing the format renderer.
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      ready.value = true;
    });
  });
});
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>
<template>
  <PdfPreview v-if="ready && file.ext === 'pdf'" :file="file" :options="options" />
  <OfdPreview v-else-if="ready && file.ext === 'ofd'" :file="file" :options="options" />
  <DocxPreview v-else-if="ready && file.ext === 'docx'" :file="file" :options="options" />
  <TiffPreview v-else-if="ready && PRINTABLE_TIFF_EXTS.has(file.ext)" :file="file" :options="options" />
  <div v-else class="paper-layout-preview">
    <div
      class="paper-sheet"
      :class="{ mono: !options.color }"
      :style="{ width: paper.width * 0.55 + 'px', height: paper.height * 0.55 + 'px' }"
    >
      <ImagePreview v-if="ready && isImage" :file="file" :options="options" />
      <div
        v-else
        class="format-paper-card"
        :style="{
          gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${grid.rows}, minmax(0, 1fr))`,
        }"
        aria-hidden="true"
      >
        <div
          v-for="slot in grid.cols * grid.rows"
          :key="slot"
          class="format-paper-slot"
          :class="{ 'is-excel': isExcel, 'is-md': isMarkdown }"
        >
          <span class="format-paper-lines"></span>
        </div>
      </div>
    </div>
    <small class="paper-caption">{{ caption }}</small>
  </div>
</template>
