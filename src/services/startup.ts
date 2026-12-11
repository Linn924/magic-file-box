let homeReady = false;
const listeners: Array<() => void> = [];

export function removeHomeStartup() {
  delete document.documentElement.dataset.homeStartup;
  document.getElementById('startup-status')?.remove();
  if (!homeReady) {
    homeReady = true;
    for (const fn of listeners.splice(0)) fn();
  }
}

export function whenHomeStartupDone(): Promise<void> {
  if (homeReady || !document.documentElement.hasAttribute('data-home-startup')) {
    return Promise.resolve();
  }
  return new Promise((resolve) => listeners.push(resolve));
}
