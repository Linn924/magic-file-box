<script setup lang="ts">
import {computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref} from 'vue';
import {paperSize, type PdfPrintOptions} from '@shared/printing';
import type {PreviewFile} from '@shared/files';

const props = defineProps<{file:PreviewFile;options:PdfPrintOptions}>();
const PdfPreview = defineAsyncComponent(() => import('@/modules/pdf/printing/PaperPreview.vue'));
const ImagePreview = defineAsyncComponent(() => import('@/modules/image/printing/PaperThumbnail.vue'));
const paper = computed(() => paperSize(props.options));
const ready = ref(false);
let frame = 0;
onMounted(() => {
  // Leave a paint opportunity for the form before importing the format renderer.
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => { ready.value = true; });
  });
});
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>
<template>
  <PdfPreview v-if="ready && file.ext === 'pdf'" :file="file" :options="options" />
  <div v-else class="paper-layout-preview">
    <div class="paper-sheet" :class="{mono:!options.color}"
      :style="{width:paper.width*0.55+'px',height:paper.height*0.55+'px'}">
      <div v-if="file.ext==='docx'" class="docx-outline" aria-hidden="true"></div>
      <ImagePreview v-else-if="ready && file.ext!=='pdf'" :file="file" :options="options"/>
    </div>
    <small class="paper-caption">{{ options.paper }} {{ options.landscape?'横向':'纵向' }} · {{ paper.width }} × {{ paper.height }} mm{{ options.color?'':' · 黑白' }}{{ file.ext==='docx'?' · 仅示意纸张':'' }}</small>
  </div>
</template>
<style scoped>
.docx-outline{width:72%;height:76%;background:repeating-linear-gradient(#9cb6ce 0 2px,transparent 2px 10px)}
</style>
