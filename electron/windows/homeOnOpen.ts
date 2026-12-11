import {dialog, type BrowserWindow} from 'electron';
import type {Settings} from '@shared/settings';

/** One decision per open batch; overlapping requests share the visible prompt. */
export function createHomeOnOpen(options: {
  home: () => BrowserWindow | undefined;
  settings: () => Settings;
  save: (value: Partial<Settings>) => unknown;
  hide: (home: BrowserWindow) => void;
  hasTray: () => boolean;
  ensureTray: () => void;
  ensureHome: () => Promise<BrowserWindow | undefined>;
  quitting: () => boolean;
}) {
  let pending: Promise<void> | undefined;
  return async () => {
    if (pending) return pending;
    if (options.quitting()) return;
    const action = options.settings().openHomeAction;
    if (action === 'keep') return;
    const home = options.home();
    if (action === 'tray') {
      if (home && !home.isDestroyed() && home.isVisible()) options.hide(home);
      else if ((!home || home.isDestroyed()) && !options.hasTray()) options.ensureTray();
      return;
    }
    if (home && !home.isDestroyed()) {
      if (!home.isVisible()) return;
    } else if (options.hasTray()) {
      return;
    }
    pending = (async () => {
      const target = home && !home.isDestroyed() ? home : await options.ensureHome();
      if (!target || target.isDestroyed() || options.quitting() || options.settings().openHomeAction !== 'ask') return;
      const result = await dialog.showMessageBox(target, {
        type: 'question',
        title: '打开文件后的主页',
        message: '是否将主页隐藏到右下角托盘？',
        detail: '预览窗口会保持打开。隐藏后可点击托盘图标恢复主页。',
        buttons: ['隐藏到托盘', '保留主页'],
        defaultId: 1,
        cancelId: 1,
        checkboxLabel: '记住我的选择，以后可在设置中修改',
        checkboxChecked: false,
      });
      if (target.isDestroyed() || options.quitting() || options.settings().openHomeAction !== 'ask') return;
      const choice = result.response === 0 ? 'tray' : 'keep';
      if (result.checkboxChecked) options.save({openHomeAction: choice});
      if (choice === 'tray') options.hide(target);
    })().catch(() => {
      dialog.showErrorBox('主页设置未完成', '文件已打开，主页保持显示。请稍后重试或在设置中修改。');
    });
    try { await pending; }
    finally { pending = undefined; }
  };
}
