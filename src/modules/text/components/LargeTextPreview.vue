<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref} from 'vue';
import type {PreviewProps} from '@/modules/types';
import RecordPreview from '@/components/preview/RecordPreview.vue';
import LogFindAll from './LogFindAll.vue';
defineProps<PreviewProps>();const emit=defineEmits<{ready:[];error:[message:string]}>();
const preview=ref<InstanceType<typeof RecordPreview>>();
function findKey(event:KeyboardEvent){
  const root=preview.value?.$el as HTMLElement|undefined,input=root?.querySelector<HTMLInputElement>('.log-search-input');
  if(input&&root?.clientWidth&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='f'){event.preventDefault();input.focus({preventScroll:true});input.select();}
}
onMounted(()=>window.addEventListener('keydown',findKey));
onBeforeUnmount(()=>window.removeEventListener('keydown',findKey));
</script>
<template><RecordPreview ref="preview" :file="file" :zoom="zoom" layout="text" :case-sensitive="file.ext!=='log'" notice="大文件按块读取原文；超长行分段显示，保留原行号。JSON 不自动格式化，Markdown 与代码不生成完整排版或语法高亮。日志支持查找全部并点击匹配行定位；其他文本查找逐块扫描后续正文。" @ready="emit('ready')" @error="emit('error',$event)">
  <template v-if="file.ext==='log'" #search="{state,navigate}">
    <label>查找日志<input v-model="state.query.value" class="log-search-input" aria-label="搜索日志" maxlength="256" placeholder="输入文字，不区分大小写"/></label>
    <LogFindAll :file="file" :query="state.query.value" :encoding="state.encoding.value" :disabled="state.busy.value" @select="navigate($event.record)"/>
  </template>
</RecordPreview></template>
