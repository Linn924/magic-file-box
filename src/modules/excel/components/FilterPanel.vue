<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import * as XLSX from 'xlsx';
import type { SheetFilter } from '@shared/files';
import PreviewPanel from '@/components/preview/PreviewPanel.vue';

const props = defineProps<{
  fileId: string;
  sheet: string;
  bounds: XLSX.Range;
  current?: SheetFilter;
  displayText: (address: string) => string;
}>();
const emit = defineEmits<{ apply: [filter?: SheetFilter] }>();
const open = defineModel<boolean>('open', { required: true });
const address = ref(''),
  column = ref(0),
  query = ref('');
const selected = ref(new Set<string>());
const range = computed(() => {
  const text = address.value.trim().toUpperCase();
  if (!/^[A-Z]{1,3}[1-9]\d{0,6}:[A-Z]{1,3}[1-9]\d{0,6}$/.test(text)) return;
  const area = XLSX.utils.decode_range(text);
  const { s, e } = area;
  if (s.r >= e.r || s.c > e.c || e.r > props.bounds.e.r || e.c > props.bounds.e.c) return;
  return area;
});
const columns = computed(() => {
  if (!open.value || !range.value) return [];
  const { s, e } = range.value;
  return Array.from({ length: e.c - s.c + 1 }, (_, i) => s.c + i);
});
watch(
  [open, () => props.current, () => props.sheet],
  () => {
    address.value = props.current?.range ?? XLSX.utils.encode_range(props.bounds);
    column.value = props.current?.columns[0]?.column ?? props.bounds.s.c;
    query.value = '';
  },
  { immediate: true },
);
watch(columns, (values) => {
  if (values.length && !values.includes(column.value)) column.value = values[0];
});
const options = computed(() => {
  const groups = new Map<string, number[]>();
  const area = range.value;
  if (!open.value) return { groups };
  if (!area) return { error: '请输入表内范围，至少包含标题行和一行数据。', groups };
  if ((area.e.r - area.s.r + 1) * (area.e.c - area.s.c + 1) > 20000)
    return { error: '筛选范围最多 20000 格，请缩小范围。', groups };
  for (let r = area.s.r + 1; r <= area.e.r; r++) {
    const text = props.displayText(XLSX.utils.encode_cell({ r, c: column.value }));
    if (!groups.has(text)) groups.set(text, []);
    groups.get(text)!.push(r);
    if (groups.size > 2000) return { error: '该列超过 2000 个不同值，请缩小范围。', groups };
  }
  return { groups };
});
const choices = computed(() => (options.value.error ? [] : [...options.value.groups.keys()]));
const shown = computed(() =>
  choices.value.filter((value) => value.toLowerCase().includes(query.value.toLowerCase())),
);
watch([choices, () => props.current], () => {
  const excluded = new Set(props.current?.columns.find((item) => item.column === column.value)?.excluded);
  selected.value = new Set(choices.value.filter((value) => !excluded.has(options.value.groups.get(value)![0])));
  query.value = '';
});
function apply() {
  if (!range.value || options.value.error) return;
  const excluded = choices.value
    .filter((value) => !selected.value.has(value))
    .flatMap((value) => options.value.groups.get(value)!);
  const conditions = props.current?.columns.filter((item) => item.column !== column.value) ?? [];
  if (excluded.length) conditions.push({ column: column.value, excluded });
  emit(
    'apply',
    conditions.length
      ? { sheet: props.sheet, range: XLSX.utils.encode_range(range.value), columns: conditions }
      : undefined,
  );
  open.value = false;
}
</script>
<template>
  <PreviewPanel
    v-model:open="open"
    title="临时筛选"
    :target="`[data-file-id='${fileId}'] .floating-tools`"
    trigger=".excel-filter-toggle"
    close-label="关闭筛选"
  >
    <form class="excel-filter" @submit.prevent="apply">
      <label
        >范围<input v-model="address" aria-label="筛选范围" placeholder="如 A1:D50" :readonly="!!current"
      /></label>
      <small>首行作为标题。多列条件同时生效，清除筛选后可更换范围。</small>
      <label
        >筛选列<select v-model="column" aria-label="筛选列">
          <option v-for="c in columns" :key="c" :value="c">
            {{ XLSX.utils.encode_col(c) }}
            {{ current?.columns.some((item) => item.column === c) ? '（已筛选）' : '' }}
          </option>
        </select></label
      >
      <p v-if="options.error" role="alert">{{ options.error }}</p>
      <template v-else>
        <input v-model="query" aria-label="搜索筛选值" placeholder="搜索筛选值" />
        <div>
          <button type="button" @click="selected = new Set(choices)">全选</button
          ><button type="button" @click="selected = new Set<string>()">全部取消</button>{{ selected.size }} /
          {{ choices.length }} 项
        </div>
        <section>
          <label v-for="value in shown" :key="value"
            ><input v-model="selected" type="checkbox" :value="value" />{{ value || '（空值）' }}</label
          >
          <small v-if="!shown.length">没有匹配值</small>
        </section>
      </template>
      <div>
        <button
          v-if="current"
          type="button"
          class="excel-filter-clear"
          @click="
            emit('apply');
            open = false;
          "
        >
          清除筛选</button
        ><button type="submit" :disabled="!!options.error">应用筛选</button>
      </div>
    </form>
  </PreviewPanel>
</template>
<style scoped>
.excel-filter {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}
.excel-filter label,
.excel-filter div {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.excel-filter input:not([type='checkbox']),
.excel-filter select {
  flex: 1 0 auto;
  min-width: 0;
}
.excel-filter section {
  flex: 1;
  min-height: 80px;
  max-height: 200px;
  overflow: auto;
  border: 1px solid var(--line);
  padding: 4px;
}
.excel-filter small {
  color: var(--muted);
}
.excel-filter p {
  color: var(--danger);
}
</style>
