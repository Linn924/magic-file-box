<script setup lang="ts">
import './styles/index.css';
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import * as XLSX from 'xlsx';
import PageNavigation from '@/components/preview/PageNavigation.vue';
import ExcelToolButton from '@/components/ui/ToolButton.vue';
import type { PreviewProps } from '@/modules/types';
import { usePreviewNotice } from '@/composables/usePreviewNotice';
import { usePreview } from './composables/usePreview';
import { useFind } from './composables/useFind';
import { visibleSheetNames } from './core/workbook/display';
import FindPanel from './components/FindPanel.vue';
import FilterPanel from './components/FilterPanel.vue';
import PreviewPanel from '@/components/preview/PreviewPanel.vue';

const props = defineProps<PreviewProps>();
const emit = defineEmits<{
  ready: [];
  error: [message: string];
  'update:zoom': [value: number];
}>();
const {
  warning,
  filter,
  applyFilter,
  range,
  displayText,
  cellVisible,
  pane,
  scroll,
  onScroll,
  jump,
  locateCell,
  freezeFirstRow,
  freezeFirstCol,
  book,
  sheetName,
  rowPage,
  colPage,
  rows,
  columns,
  colWidth,
  fontStyle,
  images,
  rowCount,
  colCount,
  pageRows,
  pageCols,
  startCol,
  endCol,
  padTop,
  padBottom,
  firstBodyRow,
  resizeColumn,
} = usePreview(props, emit);
const locateRef = ref(''),
  locateMsg = ref(''),
  locateNoticeRev = ref(0);
function reportLocateError(message: string) {
  locateMsg.value = message;
  locateNoticeRev.value++;
}
usePreviewNotice('excel-layout', warning);
usePreviewNotice(
  'excel-locate',
  () => {
    void locateNoticeRev.value;
    return locateMsg.value;
  },
  undefined,
  { transient: true },
);
const locateOpen = ref(false);
const locateInput = ref<HTMLInputElement>();
const locateError = ref('');
const locatedAddress = ref('');
const filterOpen = ref(false);
const find = useFind(book, sheetName, (address) => locateCell(address, true), cellVisible);
function clearLocated() {
  if (locatedAddress.value) locatedAddress.value = '';
}
function showFind() {
  filterOpen.value = false;
  locateOpen.value = false;
  find.open.value = true;
}
function showLocate() {
  filterOpen.value = false;
  find.open.value = false;
  locateOpen.value = true;
}
function toggleLocate() {
  if (locateOpen.value) locateOpen.value = false;
  else showLocate();
}
watch(locateOpen, async (open) => {
  if (open) {
    locateError.value = '';
    await nextTick();
    locateInput.value?.focus({ preventScroll: true });
    locateInput.value?.select();
  }
});
function findKey(event: KeyboardEvent) {
  if (!pane.value?.clientWidth) return;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.isComposing) {
    const key = event.key.toLowerCase();
    if (key === 'f') {
      event.preventDefault();
      showFind();
    } else if (key === 'g') {
      event.preventDefault();
      showLocate();
    }
  } else if (
    event.key === 'Escape' &&
    !locateOpen.value &&
    !filterOpen.value &&
    !find.open.value &&
    locatedAddress.value
  ) {
    clearLocated();
    if (!document.documentElement.classList.contains('immersive')) event.preventDefault();
  }
}
window.addEventListener('keydown', findKey);
onBeforeUnmount(() => window.removeEventListener('keydown', findKey));

const visibleSheets = computed(() => visibleSheetNames(book.value));
const anchor = ref<XLSX.CellAddress>(),
  selection = ref<XLSX.Range>();
watch([sheetName, filter], () => {
  anchor.value = selection.value = undefined;
  locateRef.value = locateMsg.value = '';
  locatedAddress.value = locateError.value = '';
  locateOpen.value = false;
});
function selectCell(address: string, event: MouseEvent) {
  clearLocated();
  if (!event.shiftKey && !window.getSelection()?.isCollapsed) {
    selection.value = undefined;
    return;
  }
  const point = XLSX.utils.decode_cell(address);
  if (!event.shiftKey || !anchor.value) anchor.value = point;
  else window.getSelection()?.removeAllRanges();
  const start = anchor.value;
  selection.value = {
    s: { r: Math.min(start.r, point.r), c: Math.min(start.c, point.c) },
    e: { r: Math.max(start.r, point.r), c: Math.max(start.c, point.c) },
  };
  locateRef.value = address;
  locateMsg.value = '';
  scroll.value?.focus({ preventScroll: true });
}
function selected(address: string) {
  if (!selection.value) return false;
  const { s, e } = selection.value,
    { r, c } = XLSX.utils.decode_cell(address);
  return r >= s.r && r <= e.r && c >= s.c && c <= e.c;
}
function copyCells(event: ClipboardEvent) {
  if (
    document.activeElement !== scroll.value ||
    !selection.value ||
    !event.clipboardData ||
    !window.getSelection()?.isCollapsed
  )
    return;
  event.preventDefault();
  const { s, e } = selection.value;
  if ((e.r - s.r + 1) * (e.c - s.c + 1) > 20000) {
    reportLocateError('一次最多复制 20000 格，请缩小选区。');
    return;
  }
  const output: string[] = [];
  let size = -1;
  for (let r = s.r; r <= e.r; r++) {
    const row: string[] = [];
    for (let c = s.c; c <= e.c; c++) {
      const address = XLSX.utils.encode_cell({ r, c });
      if (!cellVisible(address)) continue;
      const text = displayText(address);
      const field = /["\t\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
      size += field.length + 1;
      if (size > 1000000) {
        reportLocateError('复制内容过多，请缩小选区。');
        return;
      }
      row.push(field);
    }
    if (row.length) output.push(row.join('\t'));
  }
  event.clipboardData.setData('text/plain', output.join('\n'));
}
// Chromium may dispatch copy on the document body when no text is selected.
document.addEventListener('copy', copyCells);
onBeforeUnmount(() => document.removeEventListener('copy', copyCells));

async function locate() {
  const normalized = locateRef.value.trim().toUpperCase();
  if (await locateCell(normalized)) {
    locatedAddress.value = normalized;
    locateError.value = '';
    locateOpen.value = false;
    scroll.value?.focus({ preventScroll: true });
  } else {
    locateError.value = '地址无效或行列已隐藏，例如 A10、B12';
  }
}
function selectSheet(name: string) {
  filterOpen.value = false;
  sheetName.value = name;
}
watch(sheetName, () => {
  void nextTick(() => {
    const nav = pane.value?.querySelector<HTMLElement>('.sheets'),
      tab = nav?.querySelector<HTMLElement>('.active');
    if (!nav || !tab || !nav.clientWidth) return;
    const bounds = nav.getBoundingClientRect(),
      rect = tab.getBoundingClientRect();
    if (rect.left < bounds.left) nav.scrollLeft -= bounds.left - rect.left;
    else if (rect.right > bounds.right) nav.scrollLeft += rect.right - bounds.right;
  });
});
</script>
<template>
  <section ref="pane" class="excel">
    <Teleport :to="`[data-file-id='${props.file.id}'] .module-tools`" defer>
      <span class="excel-tools filebar-inline" data-excel-tools>
        <span class="preview-tool-group" data-excel-group="query">
          <ExcelToolButton
            class="excel-find-toggle"
            icon="search"
            title="查找（Ctrl+F）"
            :pressed="find.open.value"
            @click="showFind"
          />
          <ExcelToolButton
            class="excel-locate-toggle"
            icon="jump"
            title="定位（Ctrl+G）"
            :pressed="locateOpen"
            :aria-expanded="locateOpen"
            aria-haspopup="dialog"
            @click="toggleLocate"
          />
        </span>
        <span class="preview-tool-group" data-excel-group="freeze">
          <ExcelToolButton
            class="freeze-toggle freeze-row-toggle"
            icon="freeze-row"
            :title="freezeFirstRow ? '取消冻结首行' : '冻结首行'"
            :pressed="freezeFirstRow"
            @click="freezeFirstRow = !freezeFirstRow"
          />
          <ExcelToolButton
            class="freeze-toggle freeze-col-toggle"
            icon="freeze-col"
            :title="freezeFirstCol ? '取消冻结首列' : '冻结首列'"
            :pressed="freezeFirstCol"
            @click="freezeFirstCol = !freezeFirstCol"
          />
        </span>
        <span class="preview-tool-group" data-excel-group="filter">
          <span class="excel-filter-wrap">
            <ExcelToolButton
              class="excel-filter-toggle"
              icon="filter"
              :title="filter ? '临时筛选（已启用 ' + filter.columns.length + ' 列）' : '临时筛选'"
              :pressed="!!filter || filterOpen"
              :disabled="!range || range.s.r === range.e.r"
              :aria-expanded="filterOpen"
              aria-haspopup="dialog"
              @click="
                find.open.value = false;
                locateOpen = false;
                filterOpen = !filterOpen;
              "
            />
            <span v-if="filter" class="excel-filter-badge" aria-hidden="true">{{ filter.columns.length }}</span>
          </span>
          <ExcelToolButton
            v-if="filter"
            class="excel-filter-reset"
            icon="filter-clear"
            title="清除临时筛选"
            @click="applyFilter()"
          />
        </span>
      </span>
    </Teleport>
    <FindPanel :find="find" :file-id="file.id" />
    <PreviewPanel
      v-model:open="locateOpen"
      title="定位"
      :target="`[data-file-id='${file.id}'] .floating-tools`"
      trigger=".excel-locate-toggle"
      close-label="关闭定位"
    >
      <form class="excel-locate-form" novalidate @submit.prevent="locate">
        <label>
          单元格
          <input
            ref="locateInput"
            v-model="locateRef"
            class="cell-locate-input"
            placeholder="如 A10、B12"
            aria-label="定位单元格"
          />
        </label>
        <button type="submit">定位</button>
        <p v-if="locateError" role="alert">{{ locateError }}</p>
      </form>
    </PreviewPanel>
    <FilterPanel
      v-if="range"
      v-model:open="filterOpen"
      :file-id="file.id"
      :sheet="sheetName"
      :bounds="range"
      :selection="selection"
      :current="filter"
      :display-text="displayText"
      @apply="applyFilter"
    />
    <div ref="scroll" class="table-wrap" tabindex="0" @pointerdown="clearLocated" @scroll.passive="onScroll">
      <div
        v-if="rows.length"
        class="sheet-surface"
        :class="{
          'freeze-row': freezeFirstRow,
          'freeze-col': freezeFirstCol,
        }"
        :style="{
          zoom: zoom / 100,
        }"
      >
        <table class="spreadsheet preview-content">
          <colgroup>
            <col style="width: 46px" />
            <col v-for="c in columns" :key="c" :style="{ width: colWidth(c) + 'px' }" />
          </colgroup>
          <thead>
            <tr>
              <th></th>
              <th v-for="c in columns" :key="c" :data-column="c">
                {{ XLSX.utils.encode_col(c)
                }}<span
                  class="column-resize-handle"
                  role="separator"
                  aria-orientation="vertical"
                  title="拖动调整列宽"
                  @pointerdown="resizeColumn($event, c)"
                ></span>
              </th>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in rows" :key="row.r">
              <tr
                v-if="row.r === firstBodyRow && padTop > 0"
                class="row-virtual-spacer"
                aria-hidden="true"
                :style="{ height: padTop + 'px' }"
              >
                <td :colspan="columns.length + 1"></td>
              </tr>
              <tr
                :data-row="row.r"
                :style="{
                  height: row.height + 'px',
                }"
              >
                <th>{{ row.r + 1 }}</th>
                <td
                  v-for="cell in row.cells"
                  :key="cell.c"
                  :data-address="cell.address"
                  :class="{
                    'excel-find-match': find.matched(cell.address),
                    'excel-find-hit': find.marked(cell.address),
                    'excel-range-cell': selected(cell.address),
                    'excel-locate-target': locatedAddress === cell.address,
                  }"
                  @click="selectCell(cell.address, $event)"
                  :style="cell.style"
                  :rowspan="cell.rowspan"
                  :colspan="cell.colspan"
                  :title="cell.title"
                >
                  <span
                    class="excel-text-box"
                    :class="{ 'excel-text-rotated': !!cell.rotation }"
                    :data-angle="cell.rotation"
                    :style="{
                      ...(cell.rotation ? { height: cell.rotationHeight + 'px' } : {}),
                      ...(cell.clipHeight !== undefined
                        ? { maxHeight: cell.clipHeight + 'px', overflow: 'hidden' }
                        : {}),
                    }"
                    ><span
                      :style="
                        cell.rotation
                          ? {
                              display: 'inline-block',
                              transform: 'rotate(' + -cell.rotation + 'deg)',
                              whiteSpace: 'pre',
                            }
                          : undefined
                      "
                      ><template v-if="cell.rich"
                        ><span v-for="(run, i) in cell.rich" :key="i" :style="fontStyle(run.font)">{{
                          run.text
                        }}</span></template
                      ><template v-else>{{ cell.text }}</template></span
                    ></span
                  >
                </td>
              </tr>
            </template>
            <tr
              v-if="padBottom > 0"
              class="row-virtual-spacer"
              aria-hidden="true"
              :style="{ height: padBottom + 'px' }"
            >
              <td :colspan="columns.length + 1"></td>
            </tr>
          </tbody>
        </table>
        <img
          v-for="(img, i) in images"
          :key="img.id + ':' + i"
          class="sheet-image"
          :src="img.url"
          :style="img.style"
          alt="表格内嵌图片"
        />
      </div>
      <p v-else class="empty">此工作表没有数据</p>
    </div>
    <footer class="sheet-footer">
      <nav class="sheets" aria-label="工作表">
        <button
          v-for="name in visibleSheets"
          :key="name"
          :class="{ active: name === sheetName }"
          :title="name"
          @click="selectSheet(name)"
        >
          <span>{{ name }}</span>
        </button>
      </nav>
      <div v-if="colCount > pageCols">
        <button :disabled="colPage === 0" @click="colPage--">前 {{ pageCols }} 列</button
        ><span>{{ startCol + 1 }}–{{ endCol }} 列</span
        ><button :disabled="endCol >= colCount" @click="colPage++">后 {{ pageCols }} 列</button>
      </div>
    </footer>
    <Teleport :to="`[data-file-id='${file.id}'] .file-details`" defer
      ><span
        class="sheet-dimensions"
        :title="rowCount.toLocaleString() + ' 行 · ' + colCount.toLocaleString() + ' 列'"
        >{{ rowCount.toLocaleString() }} 行 · {{ colCount.toLocaleString() }} 列</span
      ></Teleport
    >
    <PageNavigation
      v-if="rowCount > pageRows"
      :current="rowPage + 1"
      :total="Math.ceil(rowCount / pageRows)"
      label="行分组"
      @jump="jump"
    />
  </section>
</template>
