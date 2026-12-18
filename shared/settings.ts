import { normalizeLanguageMappings, type LanguageMappingRule } from './languageMapping';

export type Theme = 'light' | 'dark' | 'system';
export interface Settings {
  theme: Theme;
  softDarkPaper: boolean;
  closeAction: 'quit' | 'tray';
  openHomeAction: 'tray' | 'keep';
  multiFileMode: 'tabs' | 'windows';
  defaultZoom: number;
  maximizePreview: boolean;
  checkUpdatesOnStart: boolean;
  codePreset: 'default' | 'soft' | 'contrast';
  languageMappings: LanguageMappingRule[];
}
export const defaults: Settings = {
  theme: 'light',
  softDarkPaper: true,
  closeAction: 'tray',
  openHomeAction: 'keep',
  multiFileMode: 'tabs',
  defaultZoom: 100,
  maximizePreview: true,
  checkUpdatesOnStart: true,
  codePreset: 'default',
  languageMappings: [],
};
export function normalizeSettings(input: Partial<Settings> = {}, base: Settings = defaults): Settings {
  return {
    theme: ['light', 'dark', 'system'].includes(input.theme ?? '') ? input.theme! : base.theme,
    softDarkPaper: typeof input.softDarkPaper === 'boolean' ? input.softDarkPaper : base.softDarkPaper,
    closeAction: ['quit', 'tray'].includes(input.closeAction ?? '') ? input.closeAction! : base.closeAction,
    openHomeAction: ['tray', 'keep'].includes(input.openHomeAction ?? '')
      ? input.openHomeAction!
      : base.openHomeAction,
    multiFileMode: ['tabs', 'windows'].includes(input.multiFileMode ?? '')
      ? input.multiFileMode!
      : base.multiFileMode,
    defaultZoom: Number.isFinite(input.defaultZoom)
      ? Math.min(400, Math.max(25, Math.round(input.defaultZoom!)))
      : base.defaultZoom,
    maximizePreview: typeof input.maximizePreview === 'boolean' ? input.maximizePreview : base.maximizePreview,
    checkUpdatesOnStart:
      typeof input.checkUpdatesOnStart === 'boolean' ? input.checkUpdatesOnStart : base.checkUpdatesOnStart,
    codePreset: ['default', 'soft', 'contrast'].includes(input.codePreset ?? '')
      ? input.codePreset!
      : base.codePreset,
    languageMappings:
      input.languageMappings !== undefined
        ? normalizeLanguageMappings(input.languageMappings)
        : normalizeLanguageMappings(base.languageMappings),
  };
}
