<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { LANGUAGE_NAMES, LANGUAGE_OPTIONS, type LanguageId } from '@shared/languageMapping';

const props = defineProps<{
  lang: LanguageId;
  isTemporary: boolean;
  sourceLabel: string;
}>();

const emit = defineEmits<{
  select: [lang: LanguageId];
  reset: [];
  manage: [];
}>();

const open = ref(false);
const query = ref('');
const triggerRef = ref<HTMLButtonElement>();
const popoverRef = ref<HTMLElement>();
const searchRef = ref<HTMLInputElement>();
const position = ref({ top: 0, left: 0 });

const activeLabel = computed(() => LANGUAGE_NAMES[props.lang] || '纯文本');

const filteredOptions = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return LANGUAGE_OPTIONS;
  return LANGUAGE_OPTIONS.filter(
    (option) =>
      option.label.toLowerCase().includes(q) || option.id.toLowerCase().includes(q),
  );
});

function updatePosition() {
  const btn = triggerRef.value;
  if (!btn) return;
  const rect = btn.getBoundingClientRect();
  const popWidth = 246;
  const left = Math.min(window.innerWidth - popWidth - 8, Math.max(8, rect.left));
  const top = Math.min(window.innerHeight - 310, rect.bottom + 6);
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

function pick(lang: LanguageId) {
  emit('select', lang);
  close(true);
}

function resetDefault() {
  emit('reset');
  close(true);
}

function openManage() {
  close();
  emit('manage');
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
    query.value = '';
    updatePosition();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeydown, true);
    window.addEventListener('resize', onViewportChange);
    await nextTick();
    updatePosition();
    searchRef.value?.focus({ preventScroll: true });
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
    class="text-lang-toggle"
    :class="{ 'is-temp': isTemporary }"
    title="切换预览语言（当前标签页）"
    aria-label="切换预览语言"
    aria-haspopup="dialog"
    :aria-expanded="open"
    @click="toggle"
  >
    <span class="text-lang-label">{{ activeLabel }}</span>
    <span v-if="isTemporary" class="text-lang-temp">临时</span>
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
      class="text-lang-popover"
      role="dialog"
      aria-label="选择预览语言"
      :style="{ top: `${position.top}px`, left: `${position.left}px` }"
    >
      <div class="text-lang-pop-head">
        <div class="text-lang-pop-meta">当前来源：{{ sourceLabel }}</div>
        <input
          ref="searchRef"
          v-model="query"
          type="text"
          class="text-lang-pop-search"
          aria-label="搜索语言"
          placeholder="搜索语言…"
        />
      </div>
      <div class="text-lang-pop-list">
        <button
          v-for="option in filteredOptions"
          :key="option.id"
          type="button"
          class="text-lang-opt"
          :class="{ 'is-selected': option.id === lang }"
          @click="pick(option.id)"
        >
          <span>{{ option.label }}</span>
          <span v-if="option.id === lang" aria-hidden="true">✓</span>
        </button>
        <p v-if="!filteredOptions.length" class="text-lang-pop-empty">无匹配语言</p>
      </div>
      <div class="text-lang-pop-foot">
        <button type="button" :disabled="!isTemporary" @click="resetDefault">恢复默认</button>
        <button type="button" @click="openManage">管理映射规则</button>
      </div>
    </div>
  </Teleport>
</template>
