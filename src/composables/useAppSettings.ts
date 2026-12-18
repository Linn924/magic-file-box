import {ref, onBeforeUnmount, type Ref} from 'vue';
import {defaults, type Settings} from '@shared/settings';

export function useAppSettings(error: Ref<string>) {
  const settings = ref<Settings>({...defaults});
  const resolvedTheme = ref<'light' | 'dark'>('light');
  let unsubscribe: (() => void) | undefined;
  const media = matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const nextTheme = settings.value.theme === 'system'
      ? media.matches ? 'dark' : 'light'
      : settings.value.theme;
    resolvedTheme.value = nextTheme;
    document.documentElement.dataset.codePreset = settings.value.codePreset;
    document.documentElement.dataset.theme = nextTheme;
    document.documentElement.dataset.softPaper = settings.value.softDarkPaper ? 'true' : 'false';
  }
  async function save(value: Partial<Settings>) {
    try {
      const plain = JSON.parse(JSON.stringify(value)) as Partial<Settings>;
      settings.value = await window.localPreview.setSettings(plain);
      applyTheme();
    } catch {
      error.value = '设置保存失败，请稍后重试。';
    }
  }

  async function initializeSettings() {
    media.addEventListener('change', applyTheme);
    try{
      settings.value = await window.localPreview.getSettings();
      applyTheme();
    }catch{
      error.value='配置读取失败，当前使用默认设置。';
    }
    unsubscribe = window.localPreview.onSettings((value) => {
      settings.value = value;
      applyTheme();
    });
  }
  onBeforeUnmount(() => {
    media.removeEventListener('change', applyTheme);
    unsubscribe?.();
  });
  return {settings, resolvedTheme, save, initializeSettings};
}
