type StashedTitle = {
  el: HTMLElement;
  original: string;
};

/**
 * Installs a borderless, outline-free custom tooltip layer that intercepts native HTML
 * `title` tooltips while hovered and restores the `title` attribute once the pointer leaves.
 */
export function installTooltips(): () => void {
  const tip = document.createElement('div');
  tip.className = 'app-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.setAttribute('aria-hidden', 'true');
  document.body.append(tip);

  let activeTarget: HTMLElement | null = null;
  let stashed: StashedTitle[] = [];
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let observer: MutationObserver | undefined;
  let lastHiddenAt = 0;

  function findTooltipOwner(target: EventTarget | null): HTMLElement | null {
    let cur = target instanceof Element ? target : null;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur === tip) return null;
      if (cur instanceof HTMLElement) {
        const title = cur.getAttribute('title');
        if (title !== null && title.trim() !== '') return cur;
        if (cur.dataset.tooltip && cur.dataset.tooltip.trim() !== '') return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function clearTimer() {
    if (showTimer !== undefined) {
      clearTimeout(showTimer);
      showTimer = undefined;
    }
  }

  function hideBubble() {
    if (tip.classList.contains('is-visible')) {
      tip.classList.remove('is-visible');
      tip.setAttribute('aria-hidden', 'true');
      lastHiddenAt = performance.now();
    }
  }

  function restoreTitles() {
    for (const item of stashed) {
      if (item.el.getAttribute('title') === null) {
        const value = item.el.dataset.tooltip ?? item.original;
        if (value) item.el.setAttribute('title', value);
      }
      delete item.el.dataset.tooltip;
    }
    stashed = [];
  }

  function restoreAndHide() {
    clearTimer();
    observer?.disconnect();
    observer = undefined;
    activeTarget = null;
    hideBubble();
    restoreTitles();
  }

  function positionTip(target: HTMLElement) {
    const text = target.dataset.tooltip || target.getAttribute('title') || '';
    if (!text.trim()) {
      hideBubble();
      return;
    }
    tip.textContent = text;
    const rect = target.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tipW = tip.offsetWidth;
    const tipH = tip.offsetHeight;
    const left = Math.max(8, Math.min(vw - tipW - 8, rect.left + rect.width / 2 - tipW / 2));
    let top = rect.bottom + 6;
    if (top + tipH > vh - 8) {
      top = Math.max(8, rect.top - tipH - 6);
    }
    tip.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  function showTipNow() {
    if (!activeTarget || !activeTarget.isConnected || !activeTarget.matches(':hover')) {
      restoreAndHide();
      return;
    }
    positionTip(activeTarget);
    if (!tip.textContent?.trim()) return;
    tip.classList.add('is-visible');
    tip.setAttribute('aria-hidden', 'false');
  }

  function stashTitlesFrom(owner: HTMLElement) {
    let cur: HTMLElement | null = owner;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const title = cur.getAttribute('title');
      if (title !== null && title.trim() !== '') {
        cur.dataset.tooltip = title;
        cur.removeAttribute('title');
        stashed.push({ el: cur, original: title });
      }
      cur = cur.parentElement;
    }
  }

  function watchTargetTitle(owner: HTMLElement) {
    observer = new MutationObserver(() => {
      if (activeTarget !== owner) return;
      const next = owner.getAttribute('title');
      if (next === null) return;
      if (next.trim() === '') {
        delete owner.dataset.tooltip;
        restoreAndHide();
        return;
      }
      owner.dataset.tooltip = next;
      const entry = stashed.find((item) => item.el === owner);
      if (entry) entry.original = next;
      else stashed.push({ el: owner, original: next });
      owner.removeAttribute('title');
      if (tip.classList.contains('is-visible')) {
        positionTip(owner);
      }
    });
    observer.observe(owner, { attributes: true, attributeFilter: ['title'] });
  }

  function onPointerOver(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    const owner = findTooltipOwner(event.target);
    if (owner && owner === activeTarget) return;
    restoreAndHide();
    if (!owner) return;
    activeTarget = owner;
    stashTitlesFrom(owner);
    watchTargetTitle(owner);
    const delay = performance.now() - lastHiddenAt < 180 ? 80 : 320;
    showTimer = setTimeout(() => {
      showTimer = undefined;
      showTipNow();
    }, delay);
  }

  function onPointerOut(event: PointerEvent) {
    if (!activeTarget) return;
    if (findTooltipOwner(event.relatedTarget) === activeTarget) return;
    restoreAndHide();
  }

  function onPointerDownOrKey() {
    clearTimer();
    hideBubble();
  }

  function onScrollOrLeave() {
    if (activeTarget || showTimer !== undefined || tip.classList.contains('is-visible')) {
      restoreAndHide();
    }
  }

  document.addEventListener('pointerover', onPointerOver, true);
  document.addEventListener('pointerout', onPointerOut, true);
  document.addEventListener('pointerdown', onPointerDownOrKey, true);
  document.addEventListener('keydown', onPointerDownOrKey, true);
  document.addEventListener('mouseleave', onScrollOrLeave);
  window.addEventListener('wheel', onScrollOrLeave, { capture: true, passive: true });
  window.addEventListener('scroll', onScrollOrLeave, { capture: true, passive: true });
  window.addEventListener('blur', onScrollOrLeave);

  return () => {
    restoreAndHide();
    document.removeEventListener('pointerover', onPointerOver, true);
    document.removeEventListener('pointerout', onPointerOut, true);
    document.removeEventListener('pointerdown', onPointerDownOrKey, true);
    document.removeEventListener('keydown', onPointerDownOrKey, true);
    document.removeEventListener('mouseleave', onScrollOrLeave);
    window.removeEventListener('wheel', onScrollOrLeave, true);
    window.removeEventListener('scroll', onScrollOrLeave, true);
    window.removeEventListener('blur', onScrollOrLeave);
    tip.remove();
  };
}
