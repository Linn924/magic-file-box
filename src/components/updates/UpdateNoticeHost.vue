<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import type { UpdateState } from '@shared/updates';

const props = defineProps<{ suppressed?: boolean }>();
const AsyncUpdateCenter = defineAsyncComponent(() => import('./UpdateCenter.vue'));
const activated = ref(false);
const pendingShow = ref(false);
const latestState = shallowRef<UpdateState>();
const cleanups: Array<() => void> = [];
let disposed = false;

onMounted(async () => {
  cleanups.push(
    window.localPreview.onUpdateState((value) => {
      latestState.value = value;
    }),
  );
  cleanups.push(
    window.localPreview.onUpdateNotice(() => {
      if (props.suppressed) return;
      pendingShow.value = true;
      activated.value = true;
    }),
  );
  try {
    const initial = await window.localPreview.getUpdateState();
    if (!disposed && !latestState.value) latestState.value = initial;
  } catch {
    /* Update status remains optional until UpdateCenter is opened. */
  }
});

onBeforeUnmount(() => {
  disposed = true;
  cleanups.forEach((fn) => fn());
});
</script>
<template>
  <AsyncUpdateCenter
    v-if="activated"
    notice
    :suppressed="suppressed"
    :initial-visible="pendingShow"
    :initial-state="latestState"
  />
</template>
