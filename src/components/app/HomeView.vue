<script setup lang="ts">
import '@/styles/app/home.css';
import { nextTick, ref } from 'vue';
import ToolbarIcon from '@/components/ui/ToolbarIcon.vue';
import FormatsDialog from './FormatsDialog.vue';
import { homeCategories, totalFormatCount } from './formatCatalog';

defineProps<{ dark?: boolean }>();
const emit = defineEmits<{ open: []; settings: []; toggleTheme: [] }>();

const showFormats = ref(false);
const allButton = ref<HTMLButtonElement>();

async function closeFormats() {
  showFormats.value = false;
  await nextTick();
  allButton.value?.focus({ preventScroll: true });
}
</script>
<template>
  <section class="welcome">
    <header class="app-header">
      <button
        type="button"
        class="home-action-btn theme-toggle-button"
        :aria-label="dark ? '切换到白天模式' : '切换到黑夜模式'"
        :title="dark ? '切换到白天模式' : '切换到黑夜模式'"
        @click="emit('toggleTheme')"
      >
        <ToolbarIcon :name="dark ? 'sun' : 'moon'" />
      </button>
      <button
        type="button"
        class="home-action-btn settings-button"
        aria-label="设置"
        title="设置（Ctrl+,）"
        @click="emit('settings')"
      >
        <ToolbarIcon name="settings" />
      </button>
    </header>
    <button type="button" class="dropzone" @click="emit('open')">
      <img class="file-icon" src="/logo.png" width="64" height="64" alt="" draggable="false" />
      <strong>打开文件</strong>
      <span class="drop-hint">拖入文件到此处，或按 Ctrl+O 选择</span>
    </button>
    <div class="formats" aria-label="支持的文件类型">
      <span
        v-for="cat in homeCategories"
        :key="cat.id"
        class="format-category"
        :title="cat.tooltip"
      >{{ cat.label }}</span>
      <button
        ref="allButton"
        type="button"
        class="formats-all-btn"
        :title="`查看全部 ${totalFormatCount} 种支持格式`"
        :aria-expanded="showFormats"
        aria-haspopup="dialog"
        @click="showFormats = true"
      >
        共 {{ totalFormatCount }} 种 ▾
      </button>
    </div>
    <FormatsDialog :open="showFormats" @close="closeFormats" />
  </section>
</template>
