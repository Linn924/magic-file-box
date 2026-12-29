/** Public contracts shared by the main process, preload and renderer. */
export type {PreviewFile} from './files';
export type {Theme, Settings} from './settings';
export type {LanguageId, LanguageMappingRule} from './languageMapping';
export {defaults, normalizeSettings} from './settings';
export {extensions} from './formats';
export type {DesktopBridge, SiblingInfo, FileChangeStatus} from './bridge';
