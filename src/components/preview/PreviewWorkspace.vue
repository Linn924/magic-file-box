<script setup lang="ts">
import '@/styles/preview.css';
import { computed, ref, shallowReactive } from 'vue';
import type { PreviewFile } from '@shared/files';
import type { TabStripHandle } from '@/components/app/types';
import { TabStrip } from '@/components/app';
import PreviewTab from '@/components/preview/PreviewTab.vue';
import PreviewLoadingCard from '@/components/preview/PreviewLoadingCard.vue';
import type { PreviewLoadingState } from '@/components/preview/loadingCard';

const props = defineProps<{
  files: PreviewFile[];
  active: string;
  secondary?: string;
  focusedPane?: 'primary' | 'secondary';
  openingFileId: string;
  previewOpenedAt: number;
  waitingForFiles: boolean;
  defaultZoom: number;
  immersive: boolean;
}>();

const emit = defineEmits<{
  select: [id: string];
  close: [id: string];
  open: [];
  settings: [];
  toggleSplit: [];
  swapSplit: [];
  focusPane: [pane: 'primary' | 'secondary'];
  startDrag: [event: DragEvent, id: string];
  endDrag: [];
  dropTab: [event: DragEvent, before?: string];
  wheel: [event: WheelEvent];
  replaceFile: [oldId: string, nextFile: PreviewFile];
}>();

const strip = ref<TabStripHandle>();
const stageEl = ref<HTMLElement>();
const splitRatio = ref(50);
let resizeDrag: { pointerId: number } | undefined;

defineExpose<TabStripHandle>({
  align: async (mode) => {
    await strip.value?.align(mode);
  },
});

const isSplit = computed(() => Boolean(props.secondary));
const focusedId = computed(() =>
  props.secondary && props.focusedPane === 'secondary' ? props.secondary : props.active,
);

const loadingStates = shallowReactive(new Map<string, PreviewLoadingState>());
const activeLoading = computed(() => {
  const focused = loadingStates.get(focusedId.value);
  if (focused?.since.value !== undefined) return focused;
  if (props.secondary) {
    const peerId = focusedId.value === props.active ? props.secondary : props.active;
    const peer = loadingStates.get(peerId);
    if (peer?.since.value !== undefined) return peer;
  }
  return focused;
});
const loadingSince = computed(() => {
  if (activeLoading.value) return activeLoading.value.since.value;
  // Keep the same card mounted while the first tab takes over the load.
  if (props.waitingForFiles || (props.active === props.openingFileId && props.active)) return props.previewOpenedAt;
});

function registerLoading(id: string, state: PreviewLoadingState | null) {
  if (state) loadingStates.set(id, state);
  else loadingStates.delete(id);
}

function isVisibleFile(id: string): boolean {
  return id === props.active || (isSplit.value && id === props.secondary);
}

function isFocusedFile(id: string): boolean {
  return isSplit.value && id === focusedId.value;
}

function paneStyle(id: string) {
  if (!isSplit.value) return undefined;
  if (id === props.active) {
    return { order: 1, flex: `0 0 calc(${splitRatio.value}% - 2px)` };
  }
  if (id === props.secondary) {
    return { order: 3, flex: '1 1 0' };
  }
  return undefined;
}

function onPanePointerDown(id: string) {
  if (!isSplit.value) return;
  if (id === props.active) emit('focusPane', 'primary');
  else if (id === props.secondary) emit('focusPane', 'secondary');
}

function startResizerDrag(event: PointerEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  resizeDrag = { pointerId: event.pointerId };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function moveResizerDrag(event: PointerEvent) {
  if (!resizeDrag || event.pointerId !== resizeDrag.pointerId || !stageEl.value) return;
  const rect = stageEl.value.getBoundingClientRect();
  if (rect.width <= 0) return;
  const raw = ((event.clientX - rect.left) / rect.width) * 100;
  splitRatio.value = Math.round(Math.max(25, Math.min(75, raw)) * 10) / 10;
}

function endResizerDrag() {
  resizeDrag = undefined;
}

function resetSplitRatio() {
  splitRatio.value = 50;
}
</script>
<template>
  <TabStrip
    ref="strip"
    :files="files"
    :active="active"
    :secondary="secondary"
    :focused-pane="focusedPane"
    @select="emit('select', $event)"
    @close="emit('close', $event)"
    @open="emit('open')"
    @settings="emit('settings')"
    @start-drag="(e, id) => emit('startDrag', e, id)"
    @end-drag="emit('endDrag')"
    @drop-tab="(e, before) => emit('dropTab', e, before)"
    @wheel="emit('wheel', $event)"
  />
  <div ref="stageEl" class="preview-stage" :class="{ 'is-split': isSplit }">
    <PreviewTab
      v-for="file in files"
      v-show="isVisibleFile(file.id)"
      :key="file.id"
      :file="file"
      :opened-at="file.id === openingFileId ? previewOpenedAt : undefined"
      :active="isVisibleFile(file.id)"
      :notice-active="isSplit ? file.id === focusedId : file.id === active"
      :class="{
        'is-split-pane': isSplit && isVisibleFile(file.id),
        'is-split-primary': isSplit && file.id === active,
        'is-split-secondary': isSplit && file.id === secondary,
        'is-pane-focused': isFocusedFile(file.id),
      }"
      :style="paneStyle(file.id)"
      :initial-zoom="defaultZoom"
      :immersive="immersive"
      :can-split="files.length >= 2"
      :split-role="isSplit ? (file.id === active ? 'primary' : file.id === secondary ? 'secondary' : 'none') : 'none'"
      @toggle-split="emit('toggleSplit')"
      @swap-split="emit('swapSplit')"
      @pointerdown="onPanePointerDown(file.id)"
      @register-loading="registerLoading(file.id, $event)"
      @replace-file="(oldId, nextFile) => emit('replaceFile', oldId, nextFile)"
    />
    <div
      v-if="isSplit"
      class="split-resizer"
      style="order: 2"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整分屏宽度"
      title="拖动调整左右分屏宽度，双击恢复等宽"
      @pointerdown="startResizerDrag"
      @pointermove="moveResizerDrag"
      @pointerup="endResizerDrag"
      @pointercancel="endResizerDrag"
      @dblclick="resetSplitRatio"
    />
  </div>
  <div id="preview-loading-target"></div>
  <Teleport defer :to="activeLoading?.target ?? '#preview-loading-target'">
    <PreviewLoadingCard
      v-if="loadingSince !== undefined"
      :started-at="loadingSince"
      :retry="activeLoading?.retry"
    />
  </Teleport>
</template>
