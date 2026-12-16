<script setup lang="ts">
import { inject, ref, type ShallowRef } from 'vue';
import ToolButton from '@/components/ui/ToolButton.vue';
import type { PreviewFile } from '@shared/contracts';
import { printError } from './errorMessage';
const props = defineProps<{ file: PreviewFile }>();
const tabs = inject<ShallowRef<PreviewFile[]>>('previewFiles');
const error = ref('');
async function open() {
  error.value = '';
  try {
    // Only the current file enters the queue. Other tabs remain owned by the preview.
    const others = (tabs?.value ?? [])
      .filter(file => file.id !== props.file.id && !file.source && !file.error && file.view?.pdfPrintAllowed !== false)
      .map(({id,name,size,ext}) => ({id,name,size,ext,bytes:new Uint8Array(),error:''}));
    await window.localPreview.openPrintPanel([props.file], others);
  } catch (e) {
    error.value = printError(e);
  }
}
</script>
<template>
  <span class="print-btn-wrap">
    <ToolButton icon="print" :class="file.ext === 'pdf' ? 'pdf-print-button' : 'file-print-button'"
      title="打印当前文件" @click="open" />
    <span v-if="error" role="alert">{{ error }}</span>
  </span>
</template>
