<script setup lang="ts">
import ToolButton from '@/components/ui/ToolButton.vue';
import type { FitMode } from '@/utils/fit';

const props = defineProps<{ modelValue: FitMode }>();
const emit = defineEmits<{ 'update:modelValue': [mode: FitMode] }>();

function toggle(mode: 'width' | 'page') {
  emit('update:modelValue', props.modelValue === mode ? 'original' : mode);
}
</script>
<template>
  <span class="fit-control" :data-fit="modelValue" aria-label="页面适配">
    <ToolButton
      class="fit-width-toggle"
      icon="fit-width"
      :pressed="modelValue === 'width'"
      :title="modelValue === 'width' ? '适合宽度（点击恢复默认）' : '适合宽度'"
      @click="toggle('width')"
    />
    <ToolButton
      class="fit-page-toggle"
      icon="fit-page"
      :pressed="modelValue === 'page'"
      :title="modelValue === 'page' ? '整页适配（点击恢复默认）' : '整页适配'"
      @click="toggle('page')"
    />
  </span>
</template>
