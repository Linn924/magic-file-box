<script setup lang="ts">
import '../styles/index.css';
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import type { PreviewProps } from '@/modules/types';
import { defaults } from '@shared/settings';
import { resolveLanguageMapping } from '@shared/languageMapping';
import { appSettingsKey } from '@/composables/appContext';
import RecordPreview from '@/components/preview/RecordPreview.vue';
import ToolButton from '@/components/ui/ToolButton.vue';
import PreviewPanel from '@/components/preview/PreviewPanel.vue';
import LogFindAll from './LogFindAll.vue';

const props = defineProps<PreviewProps>();
const emit = defineEmits<{ ready: []; error: [message: string] }>();
const appSettings = inject(appSettingsKey, ref({ ...defaults }));
const isLog = computed(() => {
  const resolved = resolveLanguageMapping(props.file.name, appSettings.value.languageMappings);
  if (resolved.kind === 'rule' || resolved.kind === 'builtin-text') return resolved.lang === 'log';
  return props.file.ext === 'log';
});
const preview = ref<InstanceType<typeof RecordPreview>>();
const searchInput = ref<HTMLInputElement>();
const logFindAll = ref<InstanceType<typeof LogFindAll>>();
const showSearch = ref(false);
const logCaseSensitive = ref(false);
const logState = ref({
  busy: false,
  status: '',
  count: 0,
  matchedLines: 0,
  selectedIndex: -1,
  totalVisible: 0,
});

function openSearch() {
  showSearch.value = true;
  void nextTick(() => {
    searchInput.value?.focus({ preventScroll: true });
    searchInput.value?.select();
  });
}

function findKey(event: KeyboardEvent) {
  const root = preview.value?.$el as HTMLElement | undefined;
  if (isLog.value && root?.clientWidth && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    openSearch();
  }
}

function onSearchPanelOpen(open: boolean, queryRef: { value: string }) {
  showSearch.value = open;
  if (!open) queryRef.value = '';
}

function onEnter(event: KeyboardEvent, query: string, busy: boolean) {
  if (event.isComposing) return;
  event.preventDefault();
  if (logState.value.totalVisible > 0) {
    logFindAll.value?.step(event.shiftKey ? -1 : 1);
  } else if (query.trim() && !busy && !logState.value.busy) {
    void logFindAll.value?.run();
  }
}

function countLabel(query: string) {
  if (logState.value.busy) return '搜索中…';
  if (!query.trim()) return '输入内容开始查找';
  if (logState.value.status) {
    return logState.value.totalVisible
      ? `${Math.max(0, logState.value.selectedIndex) + 1} / ${logState.value.totalVisible} 行`
      : '0 处匹配';
  }
  return '按 Enter 或点击查找全部';
}

onMounted(() => window.addEventListener('keydown', findKey));
onBeforeUnmount(() => window.removeEventListener('keydown', findKey));
</script>
<template>
  <RecordPreview
    ref="preview"
    :file="file"
    :zoom="zoom"
    layout="text"
    :case-sensitive="!isLog"
    notice="大文件按块读取原文；超长行分段显示，保留原行号。JSON 不自动格式化，Markdown 与代码不生成完整排版或语法高亮。日志可通过工具栏查找浮窗全文检索并定位匹配行；其他文本查找逐块扫描后续正文。"
    @ready="emit('ready')"
    @error="emit('error', $event)"
  >
    <template v-if="isLog" #search="{ state, navigate }">
      <Teleport :to="`[data-file-id='${file.id}'] .module-tools`" defer>
        <span class="text-tools filebar-inline" data-text-tools>
          <span class="preview-tool-group" data-text-group="query">
            <ToolButton
              class="text-search-toggle"
              icon="search"
              :pressed="showSearch"
              :aria-expanded="showSearch"
              aria-haspopup="dialog"
              :title="showSearch ? '收起查找窗口' : '查找日志内容（Ctrl+F）'"
              @click="onSearchPanelOpen(!showSearch, state.query)"
            />
          </span>
        </span>
      </Teleport>
      <PreviewPanel
        :open="showSearch"
        title="查找日志内容"
        :target="`[data-file-id='${file.id}'] .floating-tools`"
        trigger=".text-search-toggle"
        close-label="关闭日志搜索"
        @update:open="onSearchPanelOpen($event, state.query)"
      >
        <div class="text-search-bar" role="search">
          <div class="query-primary">
            <input
              ref="searchInput"
              v-model="state.query.value"
              class="text-search-input log-search-input"
              aria-label="搜索日志"
              placeholder="搜索"
              maxlength="256"
              @keydown.enter="onEnter($event, state.query.value, state.busy.value)"
            />
            <ToolButton class="text-search-case" icon="case" title="区分大小写" :pressed="logCaseSensitive" @click="logCaseSensitive = !logCaseSensitive" />
            <ToolButton icon="clear" title="清除搜索" :disabled="!state.query.value" @click="state.query.value = ''" />
          </div>
          <div class="query-results">
            <span class="text-search-count" aria-live="polite">{{ countLabel(state.query.value) }}</span>
            <ToolButton
              class="text-find-previous"
              icon="up"
              title="上一处匹配（Shift+Enter）"
              :disabled="!logState.totalVisible || state.busy.value"
              @click="logFindAll?.step(-1)"
            />
            <ToolButton
              class="text-find-next"
              icon="down"
              title="下一处匹配（Enter）"
              :disabled="!logState.totalVisible || state.busy.value"
              @click="logFindAll?.step(1)"
            />
          </div>
          <LogFindAll
            v-if="showSearch"
            ref="logFindAll"
            :file="file"
            :query="state.query.value"
            :encoding="state.encoding.value"
            :disabled="state.busy.value"
            :case-sensitive="logCaseSensitive"
            @select="navigate($event.record)"
            @update:state="logState = $event"
          />
        </div>
      </PreviewPanel>
    </template>
  </RecordPreview>
  <Teleport v-if="!file.ext" :to="`[data-file-id='${file.id}'] .badge`" defer>
    <span class="file-format-label">{{ isLog ? '日志' : '纯文本' }}</span>
  </Teleport>
</template>
