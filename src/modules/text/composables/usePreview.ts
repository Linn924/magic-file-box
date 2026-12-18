import { computed, onMounted, ref, watch, type Ref } from "vue";
import { usePreviewTask } from '@/composables/usePreviewTask';
import type { LanguageId } from "@shared/languageMapping";
import type { PreviewProps, PreviewEmit } from "@/modules/types";

function detectBinaryContent(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 8192);
  if (!limit) return false;
  let control = 0;
  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 32 && b !== 9 && b !== 10 && b !== 13) control++;
  }
  return control / limit > 0.1;
}

export function usePreview(props: PreviewProps, emit: PreviewEmit, effectiveLang?: Ref<LanguageId>) {
  const task = usePreviewTask();
  const pane = ref<HTMLElement>();
  const bytes = props.file.bytes;
  const encoding = ref(
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : "utf-8",
  );
  try {
    if (encoding.value === "utf-8")
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    encoding.value = "gb18030";
  }
  const raw = computed(() => new TextDecoder(encoding.value).decode(bytes));
  if (['utf-8', 'gb18030', 'utf-16le', 'utf-16be'].includes(props.file.view?.encoding ?? ''))
    encoding.value = props.file.view!.encoding!;
  watch(encoding, value => {
    props.file.view ??= { zoom: props.zoom, scroll: [] };
    props.file.view.encoding = value;
  }, { flush: 'sync' });
  const isJson = computed(() => (effectiveLang ? effectiveLang.value === 'json' : props.file.ext === 'json'));
  const possibleBinary = computed(() => detectBinaryContent(bytes));
  const pretty = computed(() => {
    if (isJson.value) {
      try {
        return JSON.stringify(JSON.parse(raw.value), null, 2);
      } catch {
        return raw.value;
      }
    }
    return raw.value;
  });
  const invalidJson = computed(() => {
    if (!isJson.value) return false;
    try {
      JSON.parse(raw.value);
      return false;
    } catch {
      return true;
    }
  });
  onMounted(() => { task.report('rendering'); emit("ready"); });

  return { pane, encoding, raw, pretty, invalidJson, possibleBinary };
}
