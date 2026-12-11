<script setup lang="ts">
import '@/styles/app/home.css';
import ToolbarIcon from '@/components/ui/ToolbarIcon.vue';
defineProps<{ dark?: boolean }>();
const emit = defineEmits<{open: []; settings: []; toggleTheme: []}>();
</script>
<template>
  <section class="welcome">
    <slot />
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
      <span class="file-icon" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M8 11V3M5 6l3-3 3 3M3 12.5h10" />
        </svg>
      </span>
      <strong>打开文件</strong>
      <span class="drop-hint">拖入文件到此处，或按 Ctrl+O 选择</span>
    </button>
    <div class="formats" aria-label="支持的文件类型">
      <span>Word</span><span>Excel</span><span>PowerPoint</span><span>PDF</span><span>图片</span><span>文本</span>
    </div>
  </section>
</template>
