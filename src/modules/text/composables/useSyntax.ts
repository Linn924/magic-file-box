import {ref,shallowRef,computed,watch,onBeforeUnmount,nextTick,toValue,type MaybeRefOrGetter,type Ref} from 'vue';
import {highlightSyntax} from '../core/syntaxClient';
import {syntaxLanguage} from '../core/languages';
import type {SyntaxData} from '../core/syntaxTypes';

export function useSyntax(
  id: string,
  text: Ref<string>,
  langInput: MaybeRefOrGetter<string | undefined>,
  beforeInstall?: () => () => void,
) {
  const data = shallowRef<SyntaxData>();
  const status = ref('');
  const lang = computed(() => syntaxLanguage(toValue(langInput) || ''));
  let revision = 0;

  watch(
    [text, lang],
    async ([value, currentLang]) => {
      const token = ++revision;
      data.value = undefined;
      status.value = currentLang && value ? '高亮处理中' : '';
      if (!currentLang || !value) return;
      const result = await highlightSyntax(id + ':source', value, currentLang);
      if (token !== revision) return;
      const restore = beforeInstall?.();
      data.value = result;
      status.value = result ? '' : '高亮不可用或超限，保留纯文本';
      await nextTick();
      if (token === revision) restore?.();
    },
    { immediate: true },
  );

  onBeforeUnmount(() => revision++);
  return { data, status, lang };
}
