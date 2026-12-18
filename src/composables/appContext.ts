import type { InjectionKey, Ref } from 'vue';
import type { LanguageId, Settings } from '@shared/contracts';

export type LanguageMappingDraft = { pattern?: string; lang?: LanguageId };

export const appSettingsKey: InjectionKey<Ref<Settings>> = Symbol('app-settings');
export const saveSettingsKey: InjectionKey<(value: Partial<Settings>) => Promise<void>> =
  Symbol('save-settings');
export const openLanguageMappingKey: InjectionKey<(draft?: LanguageMappingDraft) => void> =
  Symbol('open-language-mapping');
