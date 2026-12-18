import type { Suite } from "../context";

// Exercise input events inside the zoom popover, preset selection, stepper boundaries, and flat styling.
const suite: Suite = async (c) => {
  const win = await c.open("text.txt");
  const trigger = "document.querySelector('.zoom-trigger')";
  const input = "document.querySelector('.zoom-popover-input')";
  async function enter(
    value: string,
    mode: "enter" | "blur",
    expected: number,
  ) {
    await c.click(win, ".zoom-trigger");
    await c.check(win, "zoom popover open for " + (value || "empty"), `!!${input}`);
    await c.evaluate(
      win,
      `(()=>{const el=${input};el.focus();el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
    await c.pause(30);
    await c.evaluate(
      win,
      mode === "enter"
        ? `document.querySelector('.zoom-popover-custom').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))`
        : `${input}.blur()`,
    );
    if (mode === "blur") {
      await c.evaluate(win, "document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
    }
    await c.check(
      win,
      `${mode}: ${value || "empty"} → ${expected}%`,
      `${trigger}?.dataset.zoom==='${expected}' && Math.abs(parseFloat(getComputedStyle(document.querySelector('.text-code')).fontSize)-${(14 * expected) / 100})<0.02`,
    );
  }
  await enter("137", "enter", 137);
  await c.check(
    win,
    "non-100% zoom trigger keeps flat transparent background without highlight",
    "(()=>{const b=document.querySelector('.zoom-trigger'),s=getComputedStyle(b);return s.backgroundColor==='rgba(0, 0, 0, 0)' && s.outlineStyle==='none'})()",
  );
  await enter("175", "blur", 175);
  await enter("999", "enter", 400);
  const wideWidth = await c.evaluate<number>(win, "document.querySelector('.zoom-trigger').getBoundingClientRect().width");
  await c.check(win, "zoom-in button disabled at 400%", "document.querySelector('.zoom-in-btn').disabled===true");
  await enter("1", "blur", 25);
  await c.check(win, "zoom trigger keeps fixed width across 2 and 3 digits", `Math.abs(document.querySelector('.zoom-trigger').getBoundingClientRect().width-${wideWidth})<0.5`);
  await c.check(win, "zoom-out button disabled at 25%", "document.querySelector('.zoom-out-btn').disabled===true");
  await enter("", "blur", 25);
  await enter("137.4", "enter", 137);
  await c.click(win, ".zoom-trigger");
  await c.click(win, ".zoom-popover [data-zoom-preset='100']");
  await c.check(win, "100% preset resets zoom", "document.querySelector('.zoom-control')?.dataset.zoom==='100'");
  c.close(win);
};
export default suite;
