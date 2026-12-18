<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { clampZoom } from '@/utils/zoom';
import ToolButton from '@/components/ui/ToolButton.vue';

const PRESETS = [50, 75, 100, 125, 150, 200] as const;

const props = defineProps<{ modelValue: number }>();
const emit = defineEmits<{ 'update:modelValue': [value: number] }>();

const open = ref(false);
const draft = ref(String(props.modelValue));
const triggerRef = ref<HTMLButtonElement>();
const popoverRef = ref<HTMLElement>();
const inputRef = ref<HTMLInputElement>();
const position = ref({ top: 0, left: 0 });

watch(
  () => props.modelValue,
  (v) => {
    draft.value = String(v);
  },
);

function apply(): number {
  const number = Number(draft.value);
  const value =
    Number.isFinite(number) && draft.value.trim()
      ? clampZoom(number)
      : props.modelValue;
  draft.value = String(value);
  emit('update:modelValue', value);
  return value;
}

function updatePosition() {
  const btn = triggerRef.value;
  if (!btn) return;
  const rect = btn.getBoundingClientRect();
  const popWidth = 152;
  const left = Math.min(window.innerWidth - popWidth - 8, Math.max(8, rect.left));
  const top = Math.min(window.innerHeight - 240, rect.bottom + 6);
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

function applyAndClose() {
  apply();
  close(true);
}

function pick(value: number) {
  draft.value = String(value);
  emit('update:modelValue', value);
  close(true);
}

function onPointerDown(event: PointerEvent) {
  const target = event.target as Node | null;
  if (!target) return;
  if (triggerRef.value?.contains(target) || popoverRef.value?.contains(target)) return;
  apply();
  close();
}

function onKeydown(event: KeyboardEvent) {
  if (open.value && event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    draft.value = String(props.modelValue);
    close(true);
  }
}

function onViewportChange() {
  if (open.value) updatePosition();
}

watch(open, async (isOpen) => {
  if (isOpen) {
    draft.value = String(props.modelValue);
    updatePosition();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeydown, true);
    window.addEventListener('resize', onViewportChange);
    await nextTick();
    updatePosition();
    inputRef.value?.focus({ preventScroll: true });
    inputRef.value?.select();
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
  <div class="zoom-control" :data-zoom="modelValue">
    <ToolButton
      class="zoom-out-btn"
      icon="minus"
      title="缩小"
      :disabled="modelValue <= 25"
      @click="emit('update:modelValue', clampZoom(modelValue - 10))"
    />
    <button
      ref="triggerRef"
      type="button"
      class="toolbar-select-toggle zoom-trigger"
      :data-zoom="modelValue"
      title="缩放比例（点击选择或输入 25–400%）"
      aria-label="缩放比例"
      aria-haspopup="dialog"
      :aria-expanded="open"
      @click="toggle"
    >
      <span class="toolbar-select-label">{{ modelValue }}%</span>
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
    <ToolButton
      class="zoom-in-btn"
      icon="plus"
      title="放大"
      :disabled="modelValue >= 400"
      @click="emit('update:modelValue', clampZoom(modelValue + 10))"
    />
    <Teleport to="body">
      <div
        v-if="open"
        ref="popoverRef"
        class="toolbar-select-popover zoom-popover"
        role="dialog"
        aria-label="缩放比例选择"
        :style="{ top: `${position.top}px`, left: `${position.left}px` }"
      >
        <form class="zoom-popover-custom" novalidate @submit.prevent="applyAndClose">
          <input
            ref="inputRef"
            class="zoom-popover-input"
            :value="draft"
            inputmode="decimal"
            type="number"
            min="25"
            max="400"
            aria-label="自定义缩放比例"
            @input="draft = ($event.target as HTMLInputElement).value"
            @change="apply"
            @blur="apply"
          />
          <span>%</span>
        </form>
        <div class="toolbar-select-list">
          <button
            v-for="preset in PRESETS"
            :key="preset"
            type="button"
            class="toolbar-select-opt"
            :class="{ 'is-selected': preset === modelValue }"
            :data-zoom-preset="preset"
            @click="pick(preset)"
          >
            <span>{{ preset }}%{{ preset === 100 ? '（重置）' : '' }}</span>
            <span v-if="preset === modelValue" aria-hidden="true">✓</span>
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>
