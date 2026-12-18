import {computed,inject,onBeforeUnmount,provide,shallowRef,toValue,watch,type InjectionKey,type MaybeRefOrGetter} from 'vue';
import type {PreviewFile} from '@shared/files';

export interface PreviewNoticeAction {
  label: string;
  primary?: boolean;
  onClick: () => void;
}

export interface PreviewNoticeItem {
  text: string;
  actions?: PreviewNoticeAction[];
}

export type PreviewNoticeInput = string | PreviewNoticeItem | null | undefined;

export interface PreviewNoticeOptions {
  transient?: boolean;
}

type Entry = { owner: symbol; item: PreviewNoticeItem };
type Reporter = {
  set: (key: string, owner: symbol, value: PreviewNoticeInput, options?: PreviewNoticeOptions) => void;
  remove: (key: string, owner: symbol) => void;
};
const noticeKey: InjectionKey<Reporter> = Symbol('preview-notices');
const identity = (key: string, text: string) => JSON.stringify([key, text]);

function normalizeNotice(value: PreviewNoticeInput): PreviewNoticeItem | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const text = value.trim();
    return text ? { text } : null;
  }
  const text = value.text.trim();
  return text ? { text, actions: value.actions?.length ? value.actions : undefined } : null;
}

/** Notices and dismissals belong to this file's in-memory session only. */
export function usePreviewNoticeHost(file: PreviewFile) {
  const entries = shallowRef(new Map<string, Entry>());
  const dismissed = shallowRef(new Set(file.view?.dismissedPreviewNotices ?? []));
  const reporter: Reporter = {
    set(key, owner, value, options) {
      const next = new Map(entries.value);
      const item = normalizeNotice(value);
      if (item) {
        if (options?.transient) {
          const entryId = identity(key, item.text);
          if (dismissed.value.has(entryId)) {
            const nextDismissed = new Set(dismissed.value);
            nextDismissed.delete(entryId);
            dismissed.value = nextDismissed;
            if (file.view?.dismissedPreviewNotices) {
              file.view.dismissedPreviewNotices = [...nextDismissed];
            }
          }
        }
        next.set(key, { owner, item });
      } else if (next.get(key)?.owner === owner) next.delete(key);
      entries.value = next;
    },
    remove(key, owner) {
      if (entries.value.get(key)?.owner === owner) {
        const next = new Map(entries.value);
        next.delete(key);
        entries.value = next;
      }
    },
  };
  provide(noticeKey, reporter);
  const items = computed(() => {
    const seen = new Set<string>();
    const result: PreviewNoticeItem[] = [];
    for (const [key, entry] of entries.value) {
      if (dismissed.value.has(identity(key, entry.item.text))) continue;
      if (seen.has(entry.item.text)) continue;
      seen.add(entry.item.text);
      result.push(entry.item);
    }
    return result;
  });
  const messages = computed(() => items.value.map((item) => item.text));
  function dismiss() {
    const next = new Set(dismissed.value);
    for (const [key, entry] of entries.value) next.add(identity(key, entry.item.text));
    dismissed.value = new Set([...next].slice(-64));
    file.view ??= { zoom: 100, scroll: [] };
    file.view.dismissedPreviewNotices = [...dismissed.value];
  }
  return { items, messages, dismiss, reporter };
}

export function usePreviewNotice(
  key: string,
  message: MaybeRefOrGetter<PreviewNoticeInput>,
  targetHost?: Reporter,
  options?: PreviewNoticeOptions,
) {
  const host = targetHost ?? inject(noticeKey, undefined);
  const owner = Symbol(key);
  watch(() => toValue(message), (value) => host?.set(key, owner, value, options), { immediate: true });
  onBeforeUnmount(() => host?.remove(key, owner));
}
