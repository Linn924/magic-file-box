<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

const ENCODING_OPTIONS = [
  { id: 'utf-8', label: 'UTF-8' },
  { id: 'gb18030', label: 'GBK' },
  { id: 'utf-16le', label: 'UTF-16 LE' },
  { id: 'utf-16be', label: 'UTF-16 BE' },
] as const;

const props = defineProps<{
  modelValue: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const open = ref(false);
const triggerRef = ref<HTMLButtonElement>();
const popoverRef = ref<HTMLElement>();
const position = ref({ top: 0, left: 0 });

const activeLabel = computed(
  () => ENCODING_OPTIONS.find((item) => item.id === props.modelValue)?.label ?? 'UTF-8',
);

function updatePosition() {
  const btn = triggerRef.value;
  if (!btn) return;
  const rect = btn.getBoundingClientRect();
  const popWidth = 148;
  const left = Math.min(window.innerWidth - popWidth - 8, Math.max(8, rect.left));
  const top = Math.min(window.innerHeight - 160, rect.bottom + 6);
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

function pick(value: string) {
  emit('update:modelValue', value);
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
    class="text-lang-toggle text-encoding-toggle"
    :data-encoding="modelValue"
    title="文本编码"
    aria-label="文本编码"
    aria-haspopup="listbox"
    :aria-expanded="open"
    @click="toggle"
  >
    <span class="text-lang-label">{{ activeLabel }}</span>
    <span class="text-lang-caret" aria-hidden="true">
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
      class="text-lang-popover text-encoding-popover"
      role="listbox"
      aria-label="选择文本编码"
      :style="{ top: `${position.top}px`, left: `${position.left}px` }"
    >
      <div class="text-lang-pop-list">
        <button
          v-for="option in ENCODING_OPTIONS"
          :key="option.id"
          type="button"
          class="text-lang-opt"
          :class="{ 'is-selected': option.id === modelValue }"
          :data-encoding="option.id"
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
