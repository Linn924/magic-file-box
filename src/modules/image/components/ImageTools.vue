<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PreviewFile } from '@shared/files';
import ToolButton from '@/components/ui/ToolButton.vue';
import PreviewPanel from '@/components/preview/PreviewPanel.vue';
import { fileSize } from '@/utils/formatters';
import { imageExif } from '../core/exif';
const props = defineProps<{ file: PreviewFile; size: { width: number; height: number }; header?: Uint8Array }>();
const infoOpen = ref(false);
const fields = computed(() => imageExif(props.header ?? props.file.bytes));
</script>
<template>
  <div class="image-inspection">
    <Teleport :to="`[data-file-id='${file.id}'] .module-tools`" defer
      ><span class="preview-tool-group"
        ><ToolButton
          class="image-info-toggle"
          icon="note"
          title="图片信息与 EXIF"
          :pressed="infoOpen"
          @click="infoOpen = !infoOpen" /></span
    ></Teleport>
    <PreviewPanel
      v-model:open="infoOpen"
      title="图片信息"
      :target="`[data-file-id='${file.id}'] .floating-tools`"
      trigger=".image-info-toggle"
      close-label="关闭图片信息"
      ><dl class="image-info">
        <dt>文件</dt>
        <dd>{{ file.name }}</dd>
        <dt>格式</dt>
        <dd>{{ file.ext.toUpperCase() }}</dd>
        <dt>大小</dt>
        <dd>{{ fileSize(file.size) }}</dd>
        <dt>预览尺寸</dt>
        <dd>{{ size.width }} × {{ size.height }}</dd>
        <template v-for="field in fields" :key="field.label"
          ><dt>{{ field.label }}</dt>
          <dd>{{ field.value }}</dd></template
        >
      </dl>
      <p v-if="!fields.length" class="image-info-empty">未检测到可读取的 EXIF 信息。</p></PreviewPanel
    >
  </div>
</template>
