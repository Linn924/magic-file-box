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
    <div class="excel-find-panel" role="search">
      <div class="query-primary">
        <input
          v-model="find.query.value"
          class="excel-search-input"
          aria-label="查找内容"
          placeholder="搜索单元格内容"
          maxlength="4096"
          @keydown.enter.prevent="find.navigate($event.shiftKey ? -1 : 1)"
        />
        <ToolButton
          class="excel-find-case"
          icon="case"
          title="区分大小写"
          :pressed="find.caseSensitive.value"
          @click="find.caseSensitive.value = !find.caseSensitive.value"
        />
        <ToolButton
          icon="clear"
          title="清除搜索"
          :disabled="!find.query.value"
          @click="find.query.value = ''"
        />
      </div>
      <div class="query-options">
        <select v-model="find.source.value" aria-label="查找位置" title="查找位置">
          <option value="display">显示内容</option>
          <option value="expression">公式表达式 / 原始值</option>
        </select>
        <label class="excel-whole-check">
          <input v-model="find.whole.value" type="checkbox" />
          <span>整格匹配</span>
        </label>
      </div>
      <div class="query-results excel-find-nav">
        <span class="excel-find-count" role="status">{{
          find.busy.value
            ? '查找中…'
            : find.query.value
              ? `${find.index.value + 1} / ${find.hits.value.length} 格`
              : '输入内容开始查找'
        }}</span>
        <ToolButton
          icon="up"
          title="上一个匹配单元格（Shift+Enter）"
          :disabled="find.busy.value || !find.hits.value.length"
          @click="find.navigate(-1)"
        />
        <ToolButton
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
.excel-search-input {
  flex: 1 1 0;
  width: 0;
  min-width: 80px;
}
.excel-whole-check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
  cursor: pointer;
}
.excel-find-count {
  color: var(--muted);
  font-size: 12px;
}
.excel-find-panel p {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}
</style>
