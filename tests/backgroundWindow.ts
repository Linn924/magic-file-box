import type { App, BrowserWindow } from 'electron';

/**
 * 仅用于测试入口：保持所有测试窗口处于后台隐藏、不抢占焦点且不遮挡用户其他窗口。
 * 不改变产品正常启动行为。
 */
export function installBackgroundTestWindows(app: App): void {
  for (const flag of [
    'disable-renderer-backgrounding',
    'disable-backgrounding-occluded-windows',
    'disable-background-timer-throttling',
  ]) {
    app.commandLine.appendSwitch(flag);
  }
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

  app.on('browser-window-created', (_event, win: BrowserWindow) => {
    win.webContents.setBackgroundThrottling(false);
    win.setSkipTaskbar(true);
    win.setOpacity(0);
    win.setIgnoreMouseEvents(true);

    const rawMaximize = win.maximize.bind(win);
    const rawRestore = win.restore.bind(win);

    win.show = () => {
      if (!win.isDestroyed()) win.showInactive();
    };
    win.focus = () => {};
    win.moveTop = () => {};
    win.maximize = () => {
      if (win.isDestroyed()) return;
      win.setFocusable(false);
      try {
        rawMaximize();
      } finally {
        if (!win.isDestroyed()) win.setFocusable(true);
      }
    };
    win.restore = () => {
      if (win.isDestroyed()) return;
      win.setFocusable(false);
      try {
        rawRestore();
      } finally {
        if (!win.isDestroyed()) win.setFocusable(true);
      }
    };
  });
}
