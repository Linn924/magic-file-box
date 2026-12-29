import { computed, ref, shallowRef, watch, onBeforeUnmount, type Ref } from 'vue';
import type * as XLSX from 'xlsx';
import { cellText } from '../core/workbook/display';
import { createFindMatcher, orderedAddresses, type FindOptions } from '../core/workbook/findModel';

export function useFind(
  book: Ref<XLSX.WorkBook | undefined>,
  sheet: Ref<string>,
  locate: (address: string) => Promise<boolean>,
  visible: (address: string) => boolean,
) {
  const open = ref(false),
    query = ref(''),
    source = ref<FindOptions['source']>('display');
  const caseSensitive = ref(false),
    whole = ref(false),
    busy = ref(false);
  const hits = shallowRef<string[]>([]),
    index = ref(-1),
    message = ref('');
  const hitSet = computed(() => new Set(hits.value));
  let generation = 0,
    timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    generation++;
    clearTimeout(timer);
    busy.value = false;
  }
  async function search(id: number) {
    try {
      const ws = book.value?.Sheets[sheet.value];
      if (!ws) return;
      const matches = createFindMatcher({
        query: query.value,
        caseSensitive: caseSensitive.value,
        whole: whole.value,
        source: source.value,
      });
      const addresses = orderedAddresses(Object.keys(ws)),
        found: string[] = [];
      for (let i = 0; i < addresses.length; i++) {
        if (id !== generation) return;
        const address = addresses[i];
        if (matches(cellText(ws[address], source.value === 'expression'))) {
          if (found.length === 20000) {
            message.value = '命中过多，仅展示前 20000 格。';
            break;
          }
          found.push(address);
        }
        if (i % 300 === 299) await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      if (id !== generation) return;
      hits.value = found;
      index.value = found.length ? 0 : -1;
    } catch (error) {
      if (id === generation) message.value = (error as Error).message;
    } finally {
      if (id === generation) busy.value = false;
    }
  }
  watch([query, source, caseSensitive, whole, open, sheet, book], () => {
    cancel();
    hits.value = [];
    index.value = -1;
    message.value = '';
    if (open.value && query.value) {
      busy.value = true;
      timer = setTimeout(() => void search(generation), 120);
    }
  });
  onBeforeUnmount(cancel);
  async function navigate(direction: number) {
    if (busy.value || !hits.value.length) return;
    index.value = (index.value + direction + hits.value.length) % hits.value.length;
    const address = hits.value[index.value];
    if (!visible(address)) {
      message.value = address + ' 位于隐藏或筛除的行列中。';
      return;
    }
    message.value = '';
    await locate(address);
  }
  function matched(address: string) {
    return open.value && hitSet.value.has(address);
  }
  function marked(address: string) {
    return open.value && hits.value[index.value] === address;
  }
  return { open, query, source, caseSensitive, whole, hits, index, busy, message, navigate, matched, marked };
}
