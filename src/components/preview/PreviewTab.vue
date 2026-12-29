<script setup lang="ts">
import { ref, nextTick, watch, computed, provide, inject, onMounted, onBeforeUnmount } from "vue";
import { getPreviewModule } from "@/modules";
import FitControl from "./FitControl.vue";
import type { FitMode } from "@/utils/fit";
import type { PreviewModule } from "@/modules/types";
import ZoomControl from "./ZoomControl.vue";
import ToolButton from '@/components/ui/ToolButton.vue';
import {fileSize} from '@/utils/formatters';
import type {PreviewFile, SiblingInfo} from '@shared/contracts';
import { defaults } from '@shared/settings';
import { LANGUAGE_NAMES, resolveLanguageMapping } from '@shared/languageMapping';
import { appSettingsKey, openLanguageMappingKey, saveSettingsKey } from '@/composables/appContext';
import { usePreviewLoad } from '@/composables/usePreviewLoad';
import {usePreviewNotice, usePreviewNoticeHost} from '@/composables/usePreviewNotice';
import PreviewNotices from './PreviewNotices.vue';
import PopupTransition from '@/components/ui/PopupTransition.vue';
import type {PreviewLoadingState} from './loadingCard';
const props = defineProps<{
  file: PreviewFile;
  openedAt?: number;
  initialZoom: number;
  immersive?: boolean;
  /** Whether this tab is the active tab (for memory cache). */
  active?: boolean;
  noticeActive?: boolean;
  canSplit?: boolean;
  splitRole?: 'none' | 'primary' | 'secondary';
}>();
const emit = defineEmits<{
  registerLoading: [state: PreviewLoadingState | null];
  replaceFile: [oldId: string, nextFile: PreviewFile];
  toggleSplit: [];
  swapSplit: [];
}>();
const showSplitControls = computed(() => {
  if (!props.active || !props.canSplit) return false;
  const role = props.splitRole ?? 'none';
  return role === 'none' || role === 'secondary';
});
const isSplitPrimary = computed(() => props.splitRole === 'primary');
const appSettings = inject(appSettingsKey, ref({ ...defaults }));
const saveSettings = inject(saveSettingsKey, async () => {});
const openLanguageMapping = inject(openLanguageMappingKey, () => {});
const previewBody = ref<HTMLElement>();
const {items:notices,dismiss:dismissNotices,reporter:noticeReporter}=usePreviewNoticeHost(props.file);
const sibling = ref<SiblingInfo>({ index: -1, total: 0, hasPrev: false, hasNext: false });
const steppingSibling = ref(false);
const externalChange = ref<{ size?: number; mtimeMs?: number } | null>(null);
let disposed = false;
let siblingRevision = 0;
let checkingChange = false;
let changeTimer: ReturnType<typeof setInterval> | undefined;
const resolvedMapping = computed(() =>
  resolveLanguageMapping(props.file.name, appSettings.value.languageMappings),
);

function removeMappedRule(pattern: string, clearTemp = false) {
  const next = appSettings.value.languageMappings.filter(
    (rule) => rule.pattern.toLowerCase() !== pattern.toLowerCase(),
  );
  if (clearTemp && props.file.view?.text) {
    delete props.file.view.text.language;
  }
  void saveSettings({ languageMappings: next });
}

function keepMappedRule(pattern: string) {
  const next = appSettings.value.languageMappings.map((rule) =>
    rule.pattern.toLowerCase() === pattern.toLowerCase()
      ? { ...rule, overrodeBuiltinOnCreate: true }
      : rule,
  );
  void saveSettings({ languageMappings: next });
}

usePreviewNotice('language-mapping-native', () => {
  const notice = resolvedMapping.value.redundantNotice;
  if (!notice) return '';
  if (notice.kind === 'text-upgrade') {
    return {
      text: `当前打开的 .${notice.ext} 文件软件已原生支持（${notice.nativeLabel}），目前仍按您此前配置的映射「${notice.rule.pattern} → ${LANGUAGE_NAMES[notice.rule.lang]}」显示，可以删除此映射以使用原生支持。`,
      actions: notice.canSafeDelete
        ? [
            {
              label: '删除映射并改用原生支持',
              primary: true,
              onClick: () => removeMappedRule(notice.rule.pattern, true),
            },
            {
              label: '保留现有映射',
              onClick: () => keepMappedRule(notice.rule.pattern),
            },
          ]
        : [
            {
              label: '打开规则管理',
              onClick: () => openLanguageMapping(),
            },
          ],
    };
  }
  if (notice.kind === 'dedicated-single') {
    return {
      text: `当前 .${notice.ext} 文件已使用原生「${notice.viewerLabel}」打开，此前配置的映射「${notice.rule.pattern}」已不再需要，可以删除。`,
      actions: [
        {
          label: '删除该映射',
          primary: true,
          onClick: () => removeMappedRule(notice.rule.pattern),
        },
      ],
    };
  }
  return {
    text: `当前文件已按原生「${notice.viewerLabel}」打开。通配符规则「${notice.rule.pattern}」也会命中此后缀，为免误伤其他文件不自动删除，可按需进入规则管理检查。`,
    actions: [
      {
        label: '打开规则管理',
        onClick: () => openLanguageMapping(),
      },
    ],
  };
}, noticeReporter);
usePreviewNotice('external-file-change', () => externalChange.value ? {
  text: '文件内容已在外部更新，是否重新加载最新内容？',
  actions: [
    {
      label: '刷新内容',
      primary: true,
      onClick: () => { void reloadExternalChange(); },
    },
    {
      label: '忽略本次',
      onClick: () => { void ignoreExternalChange(); },
    },
  ],
} : '', noticeReporter, { transient: true });

function dismissNotice(){
  const restore=document.activeElement?.closest('.preview-notice');
  if (externalChange.value) {
    void ignoreExternalChange();
  }
  dismissNotices();
  if(restore)void nextTick(()=>document.querySelector<HTMLElement>(`[data-file-id="${props.file.id}"] .preview-body`)?.focus({preventScroll:true}));
}
const printAllowed=ref(props.file.view?.pdfPrintAllowed!==false);
provide('pdf:set-print-permission',(allowed:boolean,password?:string)=>{
  printAllowed.value=allowed;
  props.file.view ??= {zoom:props.initialZoom,scroll:[]};
  props.file.view.pdfPrintAllowed=allowed;
  if(password)props.file.view.pdfPassword=password;
});

function saveViewState() {
  props.file.view ??= { zoom: zoom.value, scroll: [] };
  props.file.view.zoom = zoom.value;
  props.file.view.fit = fitMode.value;
  props.file.view.scroll = scrollers().map((el) => ({
    top: el.scrollTop,
    left: el.scrollLeft,
  }));
}

const { preview, phase, error, busy, loadingSince, retry } = usePreviewLoad(props, loaded,()=>module.value?.closeFile?.(props.file.id));

async function refreshSiblingInfo() {
  if (disposed || !props.active) return;
  const rev = ++siblingRevision;
  try {
    const info = await window.localPreview.siblingInfo(props.file.id);
    if (!disposed && rev === siblingRevision) sibling.value = info;
  } catch {
    if (!disposed && rev === siblingRevision) {
      sibling.value = { index: -1, total: 0, hasPrev: false, hasNext: false };
    }
  }
}

async function stepSibling(direction: -1 | 1) {
  if (disposed || steppingSibling.value) return;
  steppingSibling.value = true;
  try {
    const nextFile = await window.localPreview.openSibling(props.file.id, direction);
    if (!disposed && nextFile) {
      emit('replaceFile', props.file.id, nextFile);
    }
  } finally {
    steppingSibling.value = false;
  }
}

function onStepSiblingEvent(event: Event) {
  const detail = (event as CustomEvent<{ id?: string; direction?: -1 | 1 }>).detail;
  if (!props.active || detail?.id !== props.file.id) return;
  if (detail.direction === -1 && sibling.value.hasPrev) void stepSibling(-1);
  else if (detail.direction === 1 && sibling.value.hasNext) void stepSibling(1);
}

async function pollFileChanged() {
  if (
    disposed ||
    !props.active ||
    phase.value !== 'ready' ||
    checkingChange ||
    externalChange.value
  ) return;
  checkingChange = true;
  try {
    const status = await window.localPreview.checkFileChanged(props.file.id);
    if (!disposed && status.changed) {
      externalChange.value = { size: status.size, mtimeMs: status.mtimeMs };
    }
  } catch {
    // Ignore transient stat errors during polling.
  } finally {
    checkingChange = false;
  }
}

async function reloadExternalChange() {
  externalChange.value = null;
  const refreshed = await window.localPreview.refreshFile(props.file.id, false);
  if (disposed || !refreshed) return;
  props.file.size = refreshed.size;
  props.file.source = refreshed.source;
  props.file.error = refreshed.error;
  props.file.bytes = new Uint8Array();
  await module.value?.closeFile?.(props.file.id);
  retry();
}

async function ignoreExternalChange() {
  externalChange.value = null;
  await window.localPreview.refreshFile(props.file.id, true);
}

function onWindowFocus() {
  void refreshSiblingInfo();
  void pollFileChanged();
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    void pollFileChanged();
  }
}

function syncChangeTimer(active: boolean) {
  if (changeTimer !== undefined) {
    clearInterval(changeTimer);
    changeTimer = undefined;
  }
  if (active && !disposed) {
    changeTimer = setInterval(() => { void pollFileChanged(); }, 3000);
  }
}

onMounted(() => {
  if (previewBody.value) emit('registerLoading', {target: previewBody.value, since: loadingSince, retry});
  window.addEventListener('preview:step-sibling', onStepSiblingEvent);
  window.addEventListener('focus', onWindowFocus);
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (props.active) {
    void refreshSiblingInfo();
    syncChangeTimer(true);
  }
});
watch(() => props.active, active => {
  if (!active && preview.value) saveViewState();
  syncChangeTimer(Boolean(active));
  if (active) {
    void refreshSiblingInfo();
    void pollFileChanged();
  }
}, { flush: 'sync' });
watch(() => appSettings.value.languageMappings, () => {
  if (props.active) void refreshSiblingInfo();
});
onBeforeUnmount(()=>{
 disposed = true;
 syncChangeTimer(false);
 window.removeEventListener('preview:step-sibling', onStepSiblingEvent);
 window.removeEventListener('focus', onWindowFocus);
 document.removeEventListener('visibilitychange', onVisibilityChange);
 emit('registerLoading', null);
 saveViewState();
 void module.value?.closeFile?.(props.file.id);
});
const module = computed(
  () =>
    getPreviewModule(
      props.file.ext,
      props.file.name,
      appSettings.value.languageMappings,
    ) as PreviewModule | undefined,
);
props.file.view ??= { zoom: props.initialZoom, scroll: [] };
const fitMode = ref<FitMode>(props.file.view.fit ?? "original");
watch(fitMode, value => { props.file.view!.fit = value; }, { flush: 'sync' });
let saved:
  | { zoom: number; fit: FitMode; scroll: Array<{ top: number; left: number }> }
  | undefined;
const scrollers = () =>
  Array.from(
    document
      .querySelector(`[data-file-id="${props.file.id}"]`)
      ?.querySelectorAll<HTMLElement>(
        ".pdf-scroll,.slide-scroll,.document-scroll,.table-wrap,.text-scroll,.image",
      ) || [],
  );
watch(
  () => props.immersive,
  async (value) => {
    if (value) {
      saved = {
        zoom: zoom.value,
        fit: fitMode.value,
        scroll: scrollers().map((el) => ({
          top: el.scrollTop,
          left: el.scrollLeft,
        })),
      };
    } else if (saved) {
      zoom.value = saved.zoom;
      fitMode.value = saved.fit;
      await nextTick();
      setTimeout(
        () =>
          scrollers().forEach((el, i) => {
            el.scrollTop = saved?.scroll[i]?.top || 0;
            el.scrollLeft = saved?.scroll[i]?.left || 0;
          }),
        150,
      );
    }
  },
);
const zoom = ref(props.file.view?.zoom ?? props.initialZoom);
function toggleFullscreen() {
  (document.activeElement as HTMLElement)?.blur();
  void window.localPreview.setFullscreen(!props.immersive);
}
async function loaded() {
  await nextTick();
  const root = document.querySelector(`[data-file-id="${props.file.id}"]`);
  root
    ?.querySelectorAll<HTMLElement>(
      ".pdf-scroll,.slide-scroll,.document-scroll,.table-wrap,.text-scroll,.image",
    )
    .forEach((el, i) => {
      const saved = props.file.view?.scroll[i];
      if (saved) {
        el.scrollTop = saved.top;
        el.scrollLeft = saved.left;
      }
    });
}
</script>
<template>
  <section class="preview-tab" :data-file-id="file.id">
    <!-- Plan B: identity strip (type · name · size) -->
    <div class="filebar idbar">
      <span class="badge" aria-label="文件格式"><span class="file-extension">{{ file.ext ? file.ext.toUpperCase() : 'FILE' }}</span></span>
      <div class="filename">
        <strong :title="file.name">{{ file.name }}</strong>
      </div>
      <span class="file-details" :data-details-for="file.id"></span>
      <small class="filesize">{{ fileSize(file.size) }}</small>
    </div>
    <!-- Plan B: action strip -->
    <div class="filebar actbar" role="toolbar" aria-label="文件预览工具">
      <span v-if="!error" class="preview-tool-group" data-preview-group="view"><ZoomControl v-model="zoom" /></span>
      <span v-if="!error && module?.pageFit && (!file.source || ['pdf','image'].includes(file.source.kind))" class="preview-tool-group" data-preview-group="fit"><FitControl v-model="fitMode" @update:model-value="zoom = 100" /><span class="fit-tools" :data-fit-tools-for="file.id"></span></span>
      <span class="module-tools" :data-tools-for="file.id"></span>
      <span class="flex-sp"></span>
      <span v-if="!isSplitPrimary && sibling.total > 1" class="preview-tool-group" data-preview-group="sibling">
        <ToolButton class="sibling-prev-button" icon="prev" :title="sibling.prevName ? `上一个文件（Alt+←）：${sibling.prevName}` : '已是目录中第一个文件'" :disabled="!sibling.hasPrev || steppingSibling" @click="stepSibling(-1)" />
        <ToolButton class="sibling-next-button" icon="next" :title="sibling.nextName ? `下一个文件（Alt+→）：${sibling.nextName}` : '已是目录中最后一个文件'" :disabled="!sibling.hasNext || steppingSibling" @click="stepSibling(1)" />
      </span>
      <span v-if="!isSplitPrimary && module?.toolbar && !error && (!file.source || file.source.kind === 'pdf') && file.ext !== 'doc' && printAllowed" class="preview-tool-group" data-preview-group="output"><component
        :is="module.toolbar"
        :file="file"
      /></span>
      <span v-if="showSplitControls" class="preview-tool-group" data-preview-group="layout">
        <ToolButton
          v-if="splitRole === 'secondary'"
          class="split-swap-button"
          icon="swap"
          title="互换左右分屏"
          @click="emit('swapSplit')"
        />
        <ToolButton
          class="split-view-toggle"
          icon="split"
          :pressed="splitRole === 'secondary'"
          :title="splitRole === 'secondary' ? '退出分屏对照（Ctrl+\\）' : '左右分屏对照（Ctrl+\\）'"
          @click="emit('toggleSplit')"
        />
      </span>
      <ToolButton v-if="!isSplitPrimary" class="immersive-toggle" icon="fullscreen" :title="immersive ? '退出全屏（Esc）' : '沉浸阅读（F11）'" :pressed="immersive" @click="toggleFullscreen" />
    </div>
    <div class="floating-tools"></div>
    <Teleport to="#preview-notice-target" defer><PopupTransition notice><PreviewNotices v-if="(noticeActive ?? active) && phase==='ready' && !error && notices.length" :file-name="file.name" :items="notices" @dismiss="dismissNotice"/></PopupTransition></Teleport>
    <div ref="previewBody" class="preview-body" tabindex="-1" :aria-busy="busy && phase !== 'password'" :data-load-phase="phase">
      <div v-if="error" class="error" role="alert">
        <strong>暂时无法预览</strong>
        <p>{{ error }}</p>
        <button v-if="!file.error" class="preview-retry" @click="retry">重新加载</button>
      </div>
      <component
        v-if="preview"
        :key="preview.key"
        :class="{ 'preview-content-pending': phase !== 'ready' && phase !== 'password' }"
        :inert="phase !== 'ready' && phase !== 'password'"
        :is="preview.file.source && module?.sourceComponent ? module.sourceComponent : module?.component"
        :file="preview.file"
        :zoom="zoom"
        :fit-mode="fitMode"
        @update:zoom="zoom = $event"
        v-on="preview.events"
      />
    </div>
  </section>
</template>
