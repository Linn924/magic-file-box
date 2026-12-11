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
  startDrag: [event: DragEvent, id: string];
  endDrag: [];
  dropTab: [event: DragEvent, before?: string];
  wheel: [event: WheelEvent];
}>();

const strip = ref<TabStripHandle>();
defineExpose<TabStripHandle>({
  align: async (mode) => {
    await strip.value?.align(mode);
  },
});

const loadingStates = shallowReactive(new Map<string, PreviewLoadingState>());
const activeLoading = computed(() => loadingStates.get(props.active));
const loadingSince = computed(() => {
  if (activeLoading.value) return activeLoading.value.since.value;
  // Keep the same card mounted while the first tab takes over the load.
  if (props.waitingForFiles || (props.active === props.openingFileId && props.active)) return props.previewOpenedAt;
});

function registerLoading(id: string, state: PreviewLoadingState | null) {
  if (state) loadingStates.set(id, state);
  else loadingStates.delete(id);
}
</script>
<template>
  <TabStrip
    ref="strip"
    :files="files"
    :active="active"
    @select="emit('select', $event)"
    @close="emit('close', $event)"
    @open="emit('open')"
    @settings="emit('settings')"
    @start-drag="(e, id) => emit('startDrag', e, id)"
    @end-drag="emit('endDrag')"
    @drop-tab="(e, before) => emit('dropTab', e, before)"
    @wheel="emit('wheel', $event)"
  />
  <PreviewTab
    v-for="file in files"
    v-show="file.id === active"
    :key="file.id"
    :file="file"
    :opened-at="file.id === openingFileId ? previewOpenedAt : undefined"
    :active="file.id === active"
    :initial-zoom="defaultZoom"
    :immersive="immersive"
    @register-loading="registerLoading(file.id, $event)"
  />
  <div id="preview-loading-target"></div>
  <Teleport defer :to="activeLoading?.target ?? '#preview-loading-target'">
    <PreviewLoadingCard
      v-if="loadingSince !== undefined"
      :started-at="loadingSince"
      :retry="activeLoading?.retry"
    />
  </Teleport>
</template>
