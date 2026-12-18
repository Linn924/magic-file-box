<script setup lang="ts">
import '@/styles/components/language-mapping.css';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import PopupTransition from '@/components/ui/PopupTransition.vue';
import ToolbarIcon from '@/components/ui/ToolbarIcon.vue';
import type { LanguageId, LanguageMappingRule, Settings } from '@shared/contracts';
import {
  analyzeObsoleteRule,
  isWildcardPattern,
  LANGUAGE_NAMES,
  LANGUAGE_OPTIONS,
  validateLanguageMappingPattern as validatePattern,
} from '@shared/languageMapping';
import type { LanguageMappingDraft } from '@/composables/appContext';

const props = defineProps<{
  open: boolean;
  settings: Settings;
  draft?: LanguageMappingDraft | null;
}>();

const emit = defineEmits<{
  close: [];
  change: [value: Partial<Settings>];
}>();

const PRESETS: ReadonlyArray<{ pattern: string; lang: LanguageId }> = [
  { pattern: '.env', lang: 'ini' },
  { pattern: '*.cfg', lang: 'ini' },
  { pattern: '*.xaml', lang: 'xml' },
  { pattern: '*.out', lang: 'log' },
  { pattern: 'Makefile', lang: 'bash' },
  { pattern: '*.json', lang: 'jsonc' },
];

const patternInput = ref<HTMLInputElement>();
const searchInput = ref<HTMLInputElement>();
const draftPattern = ref('');
const draftLang = ref<LanguageId>('ini');
const ruleSearch = ref('');
const feedback = ref<{ type: 'error' | 'warn' | 'ok'; text: string } | null>(null);
let previousFocus: HTMLElement | null = null;

const rules = computed(() => props.settings.languageMappings ?? []);

const obsoleteIndexes = computed(() => {
  const result: number[] = [];
  rules.value.forEach((rule, idx) => {
    if (analyzeObsoleteRule(rule)) result.push(idx);
  });
  return result;
});

const normalizedSearch = computed(() => ruleSearch.value.trim().toLowerCase());

const filteredRules = computed(() => {
  const q = normalizedSearch.value;
  return rules.value
    .map((rule, origIdx) => ({
      rule,
      origIdx,
      exact: !isWildcardPattern(rule.pattern),
      obsolete: analyzeObsoleteRule(rule),
    }))
    .filter(({ rule }) => {
      if (!q) return true;
      return (
        rule.pattern.toLowerCase().includes(q) ||
        rule.lang.toLowerCase().includes(q) ||
        LANGUAGE_NAMES[rule.lang].toLowerCase().includes(q)
      );
    });
});

function saveRules(next: LanguageMappingRule[]) {
  emit('change', { languageMappings: next });
}

function addRule() {
  const check = validatePattern(draftPattern.value, rules.value);
  if (!check.ok) {
    feedback.value = { type: 'error', text: check.message };
    return;
  }
  const next: LanguageMappingRule[] = [
    ...rules.value,
    {
      pattern: check.pattern,
      lang: draftLang.value,
      overrodeBuiltinOnCreate: check.overrodeBuiltinOnCreate,
    },
  ];
  saveRules(next);
  draftPattern.value = '';
  feedback.value = check.hint
    ? { type: 'warn', text: check.hint }
    : { type: 'ok', text: `已添加「${check.pattern} → ${LANGUAGE_NAMES[draftLang.value]}」。` };
}

function addPreset(preset: { pattern: string; lang: LanguageId }) {
  const check = validatePattern(preset.pattern, rules.value);
  if (!check.ok) {
    feedback.value = { type: 'error', text: check.message };
    return;
  }
  const next: LanguageMappingRule[] = [
    ...rules.value,
    {
      pattern: check.pattern,
      lang: preset.lang,
      overrodeBuiltinOnCreate: check.overrodeBuiltinOnCreate,
    },
  ];
  saveRules(next);
  feedback.value = check.hint
    ? { type: 'warn', text: check.hint }
    : { type: 'ok', text: `已添加「${check.pattern} → ${LANGUAGE_NAMES[preset.lang]}」。` };
}

function hasRule(pattern: string): boolean {
  return rules.value.some((r) => r.pattern.toLowerCase() === pattern.toLowerCase());
}

function updateRuleLang(index: number, lang: LanguageId) {
  const next = rules.value.map((rule, idx) => (idx === index ? { ...rule, lang } : rule));
  saveRules(next);
  feedback.value = null;
}

function moveRule(index: number, delta: -1 | 1) {
  const target = index + delta;
  if (target < 0 || target >= rules.value.length) return;
  const next = [...rules.value];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  saveRules(next);
}

function removeRule(index: number) {
  const next = rules.value.filter((_, idx) => idx !== index);
  saveRules(next);
  feedback.value = null;
}

function keepRuleOverride(index: number) {
  const next = rules.value.map((rule, idx) =>
    idx === index ? { ...rule, overrodeBuiltinOnCreate: true } : rule,
  );
  saveRules(next);
  feedback.value = { type: 'ok', text: '已保留此映射并标记为有意覆盖，后续不再提示清理。' };
}

function cleanObsoleteRules() {
  const before = rules.value.length;
  const next = rules.value.filter((rule) => !analyzeObsoleteRule(rule));
  const removed = before - next.length;
  saveRules(next);
  feedback.value = { type: 'ok', text: `已清理 ${removed} 条软件已原生支持的旧规则。` };
}

function clearAllRules() {
  saveRules([]);
  feedback.value = { type: 'warn', text: '已清空自定义规则。' };
}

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
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      draftPattern.value = props.draft?.pattern ?? '';
      draftLang.value = props.draft?.lang ?? 'ini';
      ruleSearch.value = '';
      feedback.value = null;
      window.addEventListener('keydown', onKeydown, true);
      await nextTick();
      patternInput.value?.focus({ preventScroll: true });
    } else {
      window.removeEventListener('keydown', onKeydown, true);
      previousFocus?.focus?.({ preventScroll: true });
      previousFocus = null;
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
      <div v-if="open" class="lang-map-backdrop" @click.self="close">
        <section
          class="lang-map-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="语言映射规则"
        >
          <header class="lang-map-header">
            <h2>语言映射规则</h2>
            <button
              type="button"
              class="lang-map-close"
              title="关闭"
              aria-label="关闭语言映射规则"
              @click="close"
            >
              <ToolbarIcon name="cancel" />
            </button>
          </header>

          <div class="lang-map-body">
            <p class="lang-map-help">
              按文件名或通配符（<code>*</code>、<code>?</code>）映射文本预览语言；精确文件名优先，通配符按列表顺序命中，专用格式（PDF / Office / 图片等）始终受保护。
            </p>

            <div v-if="obsoleteIndexes.length" class="lang-map-banner is-warn">
              <span>检测到 <strong>{{ obsoleteIndexes.length }}</strong> 条历史映射已被当前版本原生支持，不再需要手动映射。</span>
              <button type="button" class="primary" @click="cleanObsoleteRules">
                一键清理这 {{ obsoleteIndexes.length }} 条
              </button>
            </div>

            <div class="lang-map-add-card">
              <div class="lang-map-add-row">
                <input
                  ref="patternInput"
                  v-model="draftPattern"
                  type="text"
                  class="lang-map-pattern-input"
                  aria-label="文件名模式"
                  placeholder="输入模式，如 *.conf、.env.*、Dockerfile"
                  @keydown.enter.prevent="addRule"
                />
                <select v-model="draftLang" aria-label="目标语言">
                  <option v-for="option in LANGUAGE_OPTIONS" :key="option.id" :value="option.id">
                    {{ option.label }}
                  </option>
                </select>
                <button type="button" class="primary lang-map-add-btn" @click="addRule">
                  添加规则
                </button>
              </div>

              <div class="lang-map-presets">
                <span class="lang-map-preset-label">快捷示例：</span>
                <button
                  v-for="preset in PRESETS"
                  :key="preset.pattern"
                  type="button"
                  class="lang-map-chip"
                  :disabled="hasRule(preset.pattern)"
                  @click="addPreset(preset)"
                >
                  {{ preset.pattern }} → {{ LANGUAGE_NAMES[preset.lang] }}
                </button>
              </div>

              <div
                v-if="feedback"
                class="lang-map-banner"
                :class="`is-${feedback.type}`"
                role="status"
              >
                <span>{{ feedback.text }}</span>
              </div>
            </div>

            <div class="lang-map-list">
              <div class="lang-map-list-head">
                <span class="lang-map-count">
                  {{
                    normalizedSearch
                      ? `已配置规则（${filteredRules.length} / ${rules.length} 条）`
                      : `已配置规则（${rules.length} 条）`
                  }}
                </span>
                <div class="lang-map-search-box">
                  <input
                    ref="searchInput"
                    v-model="ruleSearch"
                    type="text"
                    class="lang-map-search-input"
                    aria-label="搜索已配置规则"
                    placeholder="搜索规则或语言…"
                  />
                  <button
                    v-if="ruleSearch"
                    type="button"
                    class="lang-map-search-clear"
                    title="清空搜索"
                    aria-label="清空搜索"
                    @click="ruleSearch = ''; searchInput?.focus({ preventScroll: true })"
                  >
                    <ToolbarIcon name="cancel" />
                  </button>
                </div>
              </div>

              <div class="lang-map-list-body">
                <div v-if="!rules.length" class="lang-map-empty">
                  暂无规则。可在上方添加 <code>*.conf</code>、<code>.env.*</code>、<code>Dockerfile</code> 等规则。
                </div>
                <div v-else-if="!filteredRules.length" class="lang-map-empty">
                  未找到匹配「{{ ruleSearch.trim() }}」的规则。
                </div>
                <template v-else>
                  <div
                    v-for="item in filteredRules"
                    :key="item.rule.pattern"
                    class="lang-map-row"
                  >
                    <span class="lang-map-idx">{{ item.origIdx + 1 }}</span>
                    <span class="lang-map-pill" :title="item.rule.pattern">{{ item.rule.pattern }}</span>
                    <div class="lang-map-badges">
                      <span class="lang-map-tag" :class="{ 'is-exact': item.exact }">
                        {{ item.exact ? '精确' : '通配符' }}
                      </span>
                      <span
                        v-if="item.obsolete"
                        class="lang-map-tag is-obsolete"
                        :title="`当前版本已原生支持 ${item.obsolete.nativeLabel}，可删除此规则`"
                      >
                        软件已原生支持
                      </span>
                      <span
                        v-else-if="item.rule.overrodeBuiltinOnCreate"
                        class="lang-map-tag"
                        title="有意覆盖内置默认语言"
                      >
                        覆盖内置
                      </span>
                    </div>
                    <select
                      :value="item.rule.lang"
                      :aria-label="`规则 ${item.rule.pattern} 目标语言`"
                      @change="updateRuleLang(item.origIdx, ($event.target as HTMLSelectElement).value as LanguageId)"
                    >
                      <option v-for="option in LANGUAGE_OPTIONS" :key="option.id" :value="option.id">
                        {{ option.label }}
                      </option>
                    </select>
                    <div class="lang-map-row-actions">
                      <template v-if="item.obsolete">
                        <button
                          type="button"
                          class="primary"
                          title="删除后改用软件原生支持"
                          @click="removeRule(item.origIdx)"
                        >
                          删除
                        </button>
                        <button
                          type="button"
                          title="标记为有意覆盖，不再提示"
                          @click="keepRuleOverride(item.origIdx)"
                        >
                          保留
                        </button>
                      </template>
                      <template v-else>
                        <button
                          type="button"
                          class="lang-map-btn-ghost"
                          :disabled="Boolean(normalizedSearch) || item.origIdx === 0"
                          :title="normalizedSearch ? '清空搜索后可调整顺序' : '上移优先级'"
                          @click="moveRule(item.origIdx, -1)"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          class="lang-map-btn-ghost"
                          :disabled="Boolean(normalizedSearch) || item.origIdx === rules.length - 1"
                          :title="normalizedSearch ? '清空搜索后可调整顺序' : '下移优先级'"
                          @click="moveRule(item.origIdx, 1)"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          class="lang-map-btn-ghost lang-map-btn-danger"
                          title="删除规则"
                          @click="removeRule(item.origIdx)"
                        >
                          删除
                        </button>
                      </template>
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </div>

          <footer class="lang-map-footer">
            <button
              type="button"
              class="lang-map-btn-danger"
              :disabled="!rules.length"
              @click="clearAllRules"
            >
              清空规则
            </button>
            <button type="button" class="primary" @click="close">完成</button>
          </footer>
        </section>
      </div>
    </PopupTransition>
  </Teleport>
</template>
