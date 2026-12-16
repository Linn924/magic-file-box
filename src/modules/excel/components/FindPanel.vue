<script setup lang="ts">
import PreviewPanel from '@/components/preview/PreviewPanel.vue';
import ToolButton from '@/components/ui/ToolButton.vue';
import type { useFind } from '../composables/useFind';
defineProps<{ find: ReturnType<typeof useFind>; fileId: string }>();
</script>
<template>
  <PreviewPanel
    v-model:open="find.open.value"
    title="查找"
    :target="`[data-file-id='${fileId}'] .floating-tools`"
    trigger=".excel-find-toggle"
    close-label="关闭查找"
  >
    <div class="excel-find-panel">
      <label
        >查找<input
          v-model="find.query.value"
          aria-label="查找内容"
          maxlength="4096"
          @keydown.enter.prevent="find.navigate($event.shiftKey ? -1 : 1)"
      /></label>
      <div class="excel-find-options">
        <label
          >查找位置<select v-model="find.source.value" aria-label="查找位置">
            <option value="display">显示内容</option>
            <option value="expression">公式表达式 / 原始值</option>
          </select></label
        >
      </div>
      <div class="excel-find-options">
        <label><input v-model="find.caseSensitive.value" type="checkbox" />区分大小写</label
        ><label><input v-model="find.whole.value" type="checkbox" />匹配整个单元格</label>
      </div>
      <div class="excel-find-nav">
        <span role="status">{{
          find.busy.value ? '查找中…' : `${find.index.value + 1} / ${find.hits.value.length} 格`
        }}</span
        ><ToolButton
          icon="up"
          title="上一个匹配单元格（Shift+Enter）"
          :disabled="find.busy.value || !find.hits.value.length"
          @click="find.navigate(-1)"
        /><ToolButton
          icon="down"
          title="下一个匹配单元格（Enter）"
          :disabled="find.busy.value || !find.hits.value.length"
          @click="find.navigate(1)"
        />
      </div>
      <p v-if="find.message.value" role="status">{{ find.message.value }}</p>
    </div>
  </PreviewPanel>
</template>
<style scoped>
.excel-find-panel {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1 1 auto;
}
.excel-find-panel > label {
  display: grid;
  gap: 4px;
  width: 100%;
}
.excel-find-panel input:not([type='checkbox']) {
  width: 100%;
  box-sizing: border-box;
}
.excel-find-options,
.excel-find-nav {
  display: flex;
  gap: 8px 12px;
  align-items: center;
  flex-wrap: wrap;
  width: 100%;
  box-sizing: border-box;
}
.excel-find-options label {
  display: flex;
  gap: 4px;
  align-items: center;
  min-width: 0;
}
.excel-find-options label:has(select) {
  flex: 1 1 140px;
}
.excel-find-options select {
  flex: 1 1 90px;
  min-width: 90px;
  max-width: none;
}
.excel-find-nav span {
  margin-right: auto;
}
.excel-find-panel small {
  color: var(--muted);
  line-height: 1.5;
}
.excel-find-panel p {
  margin: 0;
  color: var(--danger);
}
</style>
