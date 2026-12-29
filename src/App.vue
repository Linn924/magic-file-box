<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { useApplication } from '@/composables/useApplication';
import HomeView from '@/components/app/HomeView.vue';
import UpdateNoticeHost from '@/components/updates/UpdateNoticeHost.vue';
import NotificationStack from '@/components/ui/NotificationStack.vue';
import PopupTransition from '@/components/ui/PopupTransition.vue';
import { provideNotificationPolicy } from '@/composables/useNotificationTimeout';

const PreviewWorkspace = defineAsyncComponent(() => import('@/components/preview/PreviewWorkspace.vue'));
const SettingsPanel = defineAsyncComponent(() => import('@/components/settings/SettingsPanel.vue'));
const LanguageMappingDialog = defineAsyncComponent(() => import('@/components/settings/LanguageMappingDialog.vue'));

const {
  isPreview,
  waitingForFiles,
  openingFileId,
  previewOpenedAt,
  immersive,
  files,
  active,
  secondary,
  focusedPane,
  updateLocked,
  settings,
  resolvedTheme,
  showSettings,
  showLanguageMapping,
  languageMappingDraft,
  openLanguageMapping,
  error,
  dragging,
  tabStrip,
  select,
  openFiles,
  enter,
  leave,
  drop,
  startDrag,
  endDrag,
  dropTab,
  closeTab,
  replaceTab,
  selectTab,
  toggleSplit,
  swapSplit,
  focusPane,
  onTabsWheel,
  save,
  toggleTheme,
} = useApplication();
provideNotificationPolicy(() => showSettings.value || showLanguageMapping.value || immersive.value || updateLocked.value);
</script>
<template>
  <main
    :inert="updateLocked"
    @dragenter.prevent="enter"
    @dragleave.prevent="leave"
    @dragover.prevent
    @drop.prevent="drop"
  >
    <HomeView
      v-if="!isPreview"
      :dark="resolvedTheme === 'dark'"
      @open="select"
      @settings="showSettings = true"
      @toggle-theme="toggleTheme"
    />
    <PreviewWorkspace
      v-else
      ref="tabStrip"
      :files="files"
      :active="active"
      :secondary="secondary"
      :focused-pane="focusedPane"
      :opening-file-id="openingFileId"
      :preview-opened-at="previewOpenedAt"
      :waiting-for-files="waitingForFiles"
      :default-zoom="settings.defaultZoom"
      :immersive="immersive"
      @select="selectTab"
      @close="closeTab"
      @open="openFiles"
      @settings="showSettings = true"
      @toggle-split="toggleSplit"
      @swap-split="swapSplit"
      @focus-pane="focusPane"
      @start-drag="startDrag"
      @end-drag="endDrag"
      @drop-tab="dropTab"
      @wheel="onTabsWheel"
      @replace-file="replaceTab"
    />
    <div v-if="error" class="action-error" role="alert">
      {{ error }}<button @click="error = ''">关闭</button>
    </div>
    <div v-if="dragging" class="drag-overlay">松开鼠标，打开文件</div>
    <PopupTransition>
      <SettingsPanel
        v-if="showSettings"
        :settings="settings"
        @close="showSettings = false"
        @change="save"
        @manage-language-mappings="openLanguageMapping()"
      />
    </PopupTransition>
    <LanguageMappingDialog
      :open="showLanguageMapping"
      :settings="settings"
      :draft="languageMappingDraft"
      @close="showLanguageMapping = false; languageMappingDraft = null"
      @change="save"
    />
  </main>
  <NotificationStack :suppressed="showSettings || showLanguageMapping || immersive || updateLocked">
    <div id="preview-notice-target" class="preview-notice-target"></div>
    <UpdateNoticeHost :suppressed="showSettings || immersive || updateLocked" />
  </NotificationStack>
</template>
