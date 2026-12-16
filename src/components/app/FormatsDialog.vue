<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import PopupTransition from '@/components/ui/PopupTransition.vue';
import ToolbarIcon from '@/components/ui/ToolbarIcon.vue';
import { formatGroups, totalFormatCount } from './formatCatalog';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const query = ref('');
const searchInput = ref<HTMLInputElement>();

const normalizedQuery = computed(() => query.value.trim().toLowerCase().replace(/^\./, ''));

const filteredGroups = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return formatGroups;
  return formatGroups
    .map((group) => {
      const groupHit = group.label.toLowerCase().includes(q);
      const exts = groupHit
        ? group.exts
        : group.exts.filter((ext) => ext.slice(1).toLowerCase().includes(q));
      return { ...group, exts };
    })
    .filter((group) => group.exts.length > 0);
});

const matchedCount = computed(() =>
  filteredGroups.value.reduce((sum, group) => sum + group.exts.length, 0),
);

function close() {
  emit('close');
}

function onKeydown(event: KeyboardEvent) {
  if (props.open && event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close();
  }
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      query.value = '';
      window.addEventListener('keydown', onKeydown, true);
      await nextTick();
      searchInput.value?.focus({ preventScroll: true });
    } else {
      window.removeEventListener('keydown', onKeydown, true);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true);
});
</script>
<template>
  <Teleport to="body">
    <PopupTransition>
      <div v-if="open" class="formats-backdrop" @click.self="close">
        <section
          class="formats-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="支持的文件格式"
        >
          <header class="formats-dialog-header">
            <div class="formats-dialog-title">
              <h2>支持的文件格式（共 {{ totalFormatCount }} 种）</h2>
              <p>全部在本机只读解析，不上传且不修改源文件</p>
            </div>
            <button
              type="button"
              class="formats-close-btn"
              title="关闭"
              aria-label="关闭支持格式列表"
              @click="close"
            >
              <ToolbarIcon name="cancel" />
            </button>
          </header>
          <div class="formats-search">
            <input
              ref="searchInput"
              v-model="query"
              type="text"
              class="formats-search-input"
              aria-label="搜索支持的文件扩展名"
              placeholder="输入扩展名快速查找，如 yaml、csv、py…"
            />
            <button
              v-if="query"
              type="button"
              class="formats-search-clear"
              title="清除搜索"
              aria-label="清除搜索"
              @click="query = ''; searchInput?.focus({ preventScroll: true })"
            >
              <ToolbarIcon name="cancel" />
            </button>
          </div>
          <div class="formats-list" tabindex="0">
            <template v-if="matchedCount > 0">
              <section
                v-for="group in filteredGroups"
                :key="group.id"
                class="formats-group"
              >
                <div class="formats-group-head">
                  <strong>{{ group.label }}</strong>
                  <span>{{ group.exts.length }} 种</span>
                </div>
                <div class="formats-chips">
                  <span
                    v-for="ext in group.exts"
                    :key="ext"
                    class="formats-ext-chip"
                    :class="{ 'is-hit': Boolean(normalizedQuery && ext.slice(1).includes(normalizedQuery)) }"
                  >
                    {{ ext }}
                  </span>
                </div>
              </section>
            </template>
            <p v-else class="formats-empty">未找到包含「{{ query.trim() }}」的扩展名。</p>
          </div>
        </section>
      </div>
    </PopupTransition>
  </Teleport>
</template>
