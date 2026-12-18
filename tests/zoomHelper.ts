import type { BrowserWindow } from 'electron';
import type { TestContext } from './context';

export const zoomValueExpr = (scope = '') =>
  `document.querySelector('${scope ? scope + ' ' : ''}.zoom-control')?.dataset.zoom`;

export async function setZoom(c: TestContext, win: BrowserWindow, value: string | number) {
  await c.evaluate(win, "document.querySelector('.zoom-trigger').click()");
  await c.check(win, 'zoom popover open', "!!document.querySelector('.zoom-popover-input')");
  await c.evaluate(
    win,
    `(()=>{const i=document.querySelector('.zoom-popover-input');i.focus();i.value=${JSON.stringify(String(value))};i.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.zoom-popover-custom').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})()`,
  );
}

export async function selectFit(
  c: TestContext,
  win: BrowserWindow,
  mode: 'original' | 'width' | 'page',
) {
  if (mode === 'width') {
    await c.evaluate(win, "if(document.querySelector('.fit-control')?.dataset.fit!=='width')document.querySelector('.fit-width-toggle').click()");
  } else if (mode === 'page') {
    await c.evaluate(win, "if(document.querySelector('.fit-control')?.dataset.fit!=='page')document.querySelector('.fit-page-toggle').click()");
  } else {
    await c.evaluate(win, "(()=>{const f=document.querySelector('.fit-control')?.dataset.fit;if(f==='width')document.querySelector('.fit-width-toggle').click();else if(f==='page')document.querySelector('.fit-page-toggle').click()})()");
  }
}
