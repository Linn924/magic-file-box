<script setup lang="ts">
import { ref, nextTick, watch, computed, provide, inject, onMounted, onBeforeUnmount } from "vue";
import { getPreviewModule } from "@/modules";
import FitControl from "./FitControl.vue";
import type { FitMode } from "@/utils/fit";
import type { PreviewModule } from "@/modules/types";
import ZoomControl from "./ZoomControl.vue";
import ToolButton from '@/components/ui/ToolButton.vue';
import {fileSize} from '@/utils/formatters';
import type {PreviewFile} from '@shared/files';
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
}>();
const emit = defineEmits<{registerLoading: [state: PreviewLoadingState | null]}>();
const appSettings = inject(appSettingsKey, ref({ ...defaults }));
const saveSettings = inject(saveSettingsKey, async () => {});
const openLanguageMapping = inject(openLanguageMappingKey, () => {});
const previewBody = ref<HTMLElement>();
const {items:notices,dismiss:dismissNotices,reporter:noticeReporter}=usePreviewNoticeHost(props.file);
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
function dismissNotice(){
  const restore=document.activeElement?.closest('.preview-notice');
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
onMounted(() => {
  if (previewBody.value) emit('registerLoading', {target: previewBody.value, since: loadingSince, retry});
});
watch(() => props.active, active => { if (!active && preview.value) saveViewState(); }, { flush: 'sync' });
onBeforeUnmount(()=>{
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
      <span v-if="!error && module?.pageFit && (!file.source || ['pdf','image'].includes(file.source.kind))" class="preview-tool-group" data-preview-group="fit"><FitControl v-model="fitMode" @update:model-value="zoom = 100" /></span>
      <span class="module-tools" :data-tools-for="file.id"></span>
      <span v-if="module?.toolbar && !error && !file.source && file.ext !== 'doc' && printAllowed" class="preview-tool-group" data-preview-group="output"><component
        :is="module.toolbar"
        :file="file"
      /></span>
      <span class="flex-sp"></span>
      <ToolButton class="immersive-toggle" icon="fullscreen" :title="immersive ? '退出全屏（Esc）' : '沉浸阅读（F11）'" :pressed="immersive" @click="toggleFullscreen" />
    </div>
    <div class="floating-tools"></div>
    <Teleport to="#preview-notice-target" defer><PopupTransition notice><PreviewNotices v-if="active && phase==='ready' && !error && notices.length" :file-name="file.name" :items="notices" @dismiss="dismissNotice"/></PopupTransition></Teleport>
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
