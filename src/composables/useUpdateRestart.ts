import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue';
export function useUpdateRestart() {
  const locked = ref(false);
  let token = '',
    remove: () => void = () => {},
    resume: () => void = () => {},
    focus: HTMLElement | undefined,
    selection: [number, number] | undefined;
  const key = (event: KeyboardEvent) => {
    if (locked.value) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  onMounted(() => {
    window.addEventListener('keydown', key, true);
    remove = window.localPreview.onUpdatePrepare((value) => {
      token = value;
      focus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      selection =
        focus instanceof HTMLTextAreaElement ||
        (focus instanceof HTMLInputElement && focus.selectionStart !== null)
          ? [focus.selectionStart!, focus.selectionEnd!]
          : undefined;
      locked.value = true;
      window.localPreview.updatePrepared(token);
    });
    resume = window.localPreview.onUpdateResume((value) => {
      if (token === value) {
        token = '';
        locked.value = false;
        const target = focus,
          range = selection;
        void nextTick(() => {
          if (target?.isConnected) {
            target.focus({ preventScroll: true });
            if (range && (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement))
              target.setSelectionRange(...range);
          }
        });
      }
    });
  });
  onBeforeUnmount(() => {
    remove();
    resume();
    window.removeEventListener('keydown', key, true);
  });
  return locked;
}
