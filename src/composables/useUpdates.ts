import { ref, nextTick, onMounted, onBeforeUnmount } from 'vue';
import type { UpdateState, UpdateAction } from '@shared/updates';

export function useUpdates(
  notice = false,
  canNotify: () => boolean = () => true,
  initialVisible = false,
  initialState?: UpdateState,
) {
  const state = ref<UpdateState>(
    initialState ?? { phase: 'idle', currentVersion: '', progress: 0, transferred: 0, total: 0, message: '' },
  );
  const visible = ref(false);
  const pending = ref(false);
  let disposed = false;
  let changed = false;
  let sequence = 0;
  let checkedHere = false;
  const cleanups: Array<() => void> = [];
  const displayState = (value: UpdateState) => (value.phase === 'idle' && !checkedHere ? { ...value, message: '' } : value);
  if (initialState) state.value = displayState(initialState);

  onMounted(async () => {
    cleanups.push(
      window.localPreview.onUpdateState((value) => {
        sequence++;
        changed = true;
        state.value = displayState(value);
      }),
    );
    if (notice) {
      cleanups.push(
        window.localPreview.onUpdateNotice(() => {
          if (canNotify()) visible.value = true;
        }),
      );
      if (initialVisible && canNotify()) {
        await nextTick();
        if (!disposed && canNotify()) visible.value = true;
      }
    }
    try {
      const initial = await window.localPreview.getUpdateState();
      if (!disposed && !changed) state.value = displayState(initial);
    } catch {
      state.value.message = '更新状态暂不可用，请稍后重试。';
    }
  });

  onBeforeUnmount(() => {
    disposed = true;
    cleanups.forEach((fn) => fn());
  });

  async function act(action: UpdateAction) {
    if (pending.value && action !== 'cancel') return;
    if (action === 'check') checkedHere = true;
    if (action !== 'cancel') pending.value = true;
    const before = sequence;
    try {
      const result = await window.localPreview.updateAction(action);
      if (!disposed && sequence === before) state.value = displayState(result);
    } catch {
      state.value.message = '更新未完成，请稍后重试。';
    } finally {
      if (action !== 'cancel') pending.value = false;
    }
  }

  return { state, visible, pending, act };
}
