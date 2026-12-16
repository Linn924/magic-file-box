<script setup lang="ts">
import '@/styles/app/home.css';
import ToolbarIcon from '@/components/ui/ToolbarIcon.vue';
defineProps<{ dark?: boolean }>();
const emit = defineEmits<{open: []; settings: []; toggleTheme: []}>();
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
      <span>Word</span><span>Excel</span><span>PowerPoint</span><span>PDF</span><span>图片</span><span>文本</span>
    </div>
  </section>
</template>
