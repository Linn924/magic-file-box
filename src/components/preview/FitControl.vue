<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { FitMode } from '@/utils/fit';

const FIT_OPTIONS: ReadonlyArray<{ id: FitMode; label: string }> = [
  { id: 'original', label: '默认显示' },
  { id: 'width', label: '适合宽度' },
  { id: 'page', label: '整页适配' },
];

const props = defineProps<{ modelValue: FitMode }>();
const emit = defineEmits<{ 'update:modelValue': [mode: FitMode] }>();

const open = ref(false);
const triggerRef = ref<HTMLButtonElement>();
const popoverRef = ref<HTMLElement>();
const position = ref({ top: 0, left: 0 });

const activeLabel = computed(
  () => FIT_OPTIONS.find((item) => item.id === props.modelValue)?.label ?? '默认显示',
);

function updatePosition() {
  const btn = triggerRef.value;
  if (!btn) return;
  const rect = btn.getBoundingClientRect();
  const popWidth = 136;
  const left = Math.min(window.innerWidth - popWidth - 8, Math.max(8, rect.left));
  const top = Math.min(window.innerHeight - 130, rect.bottom + 6);
  position.value = { top: Math.max(8, top), left };
}

function close(restoreFocus = false) {
  if (!open.value) return;
  open.value = false;
  if (restoreFocus) {
    void nextTick(() => triggerRef.value?.focus({ preventScroll: true }));
  }
}

function toggle() {
  if (open.value) close();
  else open.value = true;
}

function pick(mode: FitMode) {
  emit('update:modelValue', mode);
  close(true);
}

function onPointerDown(event: PointerEvent) {
  const target = event.target as Node | null;
  if (!target) return;
  if (triggerRef.value?.contains(target) || popoverRef.value?.contains(target)) return;
  close();
}

function onKeydown(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close(true);
  }
}

function onViewportChange() {
  if (open.value) updatePosition();
}

watch(open, async (isOpen) => {
  if (isOpen) {
    updatePosition();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeydown, true);
    window.addEventListener('resize', onViewportChange);
    await nextTick();
    updatePosition();
  } else {
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('keydown', onKeydown, true);
    window.removeEventListener('resize', onViewportChange);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDown, true);
  window.removeEventListener('keydown', onKeydown, true);
  window.removeEventListener('resize', onViewportChange);
});
</script>
<template>
  <button
    ref="triggerRef"
    type="button"
    class="toolbar-select-toggle fit-control-toggle"
    :data-fit="modelValue"
    title="页面适配：默认显示 / 适合宽度 / 整页适配"
    aria-label="页面适配"
    aria-haspopup="listbox"
    :aria-expanded="open"
    @click="toggle"
  >
    <span class="toolbar-select-label">{{ activeLabel }}</span>
    <span class="toolbar-select-caret" aria-hidden="true">
      <svg viewBox="0 0 12 12" width="12" height="12">
        <path
          d="m3 4.5 3 3 3-3"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </span>
  </button>
  <Teleport to="body">
    <div
      v-if="open"
      ref="popoverRef"
      class="toolbar-select-popover fit-control-popover"
      role="listbox"
      aria-label="选择页面适配"
      :style="{ top: `${position.top}px`, left: `${position.left}px` }"
    >
      <div class="toolbar-select-list">
        <button
          v-for="option in FIT_OPTIONS"
          :key="option.id"
          type="button"
          class="toolbar-select-opt"
          :class="{ 'is-selected': option.id === modelValue }"
          :data-fit="option.id"
          role="option"
          :aria-selected="option.id === modelValue"
          @click="pick(option.id)"
        >
          <span>{{ option.label }}</span>
          <span v-if="option.id === modelValue" aria-hidden="true">✓</span>
        </button>
      </div>
    </div>
  </Teleport>
</template>
