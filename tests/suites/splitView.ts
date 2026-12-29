import assert from "node:assert/strict";
import type { Suite } from "../context";

const suite: Suite = async (c) => {
  const win = (
    await c.program.openPaths(
      [c.fixture("text.txt"), c.fixture("data.json"), c.fixture("document.pdf")],
      "tabs",
    )
  )[0];
  try {
    await c.check(
      win,
      "multi-tab preview exposes split-view toggle in active action bar rather than tab strip",
      "document.querySelectorAll('.tab').length === 3 && !document.querySelector('.tab-actions .split-view-toggle, .tab-actions .split-swap-button') && !!document.querySelector('.preview-tab:not([style*=\"display: none\"]) .actbar [data-preview-group=layout] .split-view-toggle')",
    );

    await c.click(win, ".preview-tab:not([style*='display: none']) .actbar .split-view-toggle");
    await c.check(
      win,
      "clicking split-view shows two panes side by side with controls only in secondary action bar",
      "(()=>{const stage=document.querySelector('.preview-stage');const left=document.querySelector('.preview-tab.is-split-primary');const right=document.querySelector('.preview-tab.is-split-secondary');const resizer=document.querySelector('.split-resizer');const peerTab=document.querySelector('.tab.split-peer');if(!stage?.classList.contains('is-split')||!left||!right||!resizer||!peerTab)return false;const lr=left.getBoundingClientRect(),rr=right.getBoundingClientRect();return lr.width>150&&rr.width>150&&lr.right<=rr.left+8&&left.querySelector('.preview-body')?.dataset.loadPhase==='ready'&&right.querySelector('.preview-body')?.dataset.loadPhase==='ready'&&!left.querySelector('.actbar [data-preview-group=sibling], .actbar [data-preview-group=output], .actbar [data-preview-group=layout], .actbar .immersive-toggle')&&!!right.querySelector('.actbar [data-preview-group=sibling]')&&!!right.querySelector('.actbar [data-preview-group=output]')&&!!right.querySelector('.actbar [data-preview-group=layout] .split-swap-button')&&!!right.querySelector('.actbar [data-preview-group=layout] .split-view-toggle')&&!!right.querySelector('.actbar .immersive-toggle')&&!document.querySelector('.pane-role-pill, .tab-pane-tag')&&left.classList.contains('is-pane-focused')&&!right.classList.contains('is-pane-focused')&&getComputedStyle(left,'::after').boxShadow!=='none'&&getComputedStyle(right,'::after').boxShadow==='none'&&getComputedStyle(peerTab).boxShadow==='none';})()",
    );

    await c.evaluate(
      win,
      "document.querySelector('.preview-tab.is-split-secondary')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))",
    );
    await c.check(
      win,
      "clicking right pane focuses secondary split pane",
      "(()=>{const left=document.querySelector('.preview-tab.is-split-primary');const right=document.querySelector('.preview-tab.is-split-secondary');return !!left&&!!right&&right.classList.contains('is-pane-focused')&&!left.classList.contains('is-pane-focused')&&getComputedStyle(right,'::after').boxShadow!=='none'&&getComputedStyle(left,'::after').boxShadow==='none';})()",
    );

    await c.evaluate(
      win,
      "[...document.querySelectorAll('.tab')].find(t => t.textContent?.includes('document.pdf'))?.click()",
    );
    await c.check(
      win,
      "selecting third tab replaces only the focused right split pane",
      "document.querySelector('.preview-tab.is-split-primary .filename strong')?.textContent === 'text.txt' && document.querySelector('.preview-tab.is-split-secondary .filename strong')?.textContent === 'document.pdf' && document.querySelector('.preview-tab.is-split-secondary .preview-body')?.dataset.loadPhase === 'ready'",
    );

    await c.click(win, ".split-swap-button");
    await c.check(
      win,
      "swap button reverses left and right split panes",
      "document.querySelector('.preview-tab.is-split-primary .filename strong')?.textContent === 'document.pdf' && document.querySelector('.preview-tab.is-split-secondary .filename strong')?.textContent === 'text.txt'",
    );

    await c.evaluate(
      win,
      "window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', ctrlKey: true, bubbles: true, cancelable: true }))",
    );
    await c.check(
      win,
      "Ctrl+\\\\ exits split view cleanly while preserving all tabs",
      "!document.querySelector('.preview-stage.is-split') && !document.querySelector('.pane-role-pill, .tab-pane-tag') && document.querySelectorAll('.tab').length === 3 && [...document.querySelectorAll('.preview-tab')].filter(el => getComputedStyle(el).display !== 'none').length === 1 && !!document.querySelector('.preview-tab:not([style*=\"display: none\"]) .actbar .immersive-toggle')",
    );
    assert.equal(
      await c.evaluate(
        win,
        "[...document.querySelectorAll('.preview-tab')].filter(el => getComputedStyle(el).display !== 'none').length",
      ),
      1,
    );
  } finally {
    c.close(win);
  }
};

export default suite;
