import assert from 'node:assert/strict';
import { existsSync, writeFileSync, readFileSync } from 'node:fs';
import { app } from 'electron';
import path from 'node:path';
import type { Suite } from '../../../../tests/context';
const suite: Suite = async (c) => {
  const source = '/* comment */\nconst value = 42;\nfunction greet(){ return "hello"; }',
    md =
      '# Reading\n\n```js\n' +
      source +
      '\n```\n\n' +
      Array.from({ length: 55 }, (_, i) => 'Paragraph ' + i + '\n').join('\n');
  for (const [name, text] of [
    ['appearance-source.js', source],
    ['appearance-reading.md', md],
    [
      'appearance-long-wrapped.js',
      Array.from(
        { length: 4001 },
        (_, i) => 'const row' + i + ' = ' + i + '; // ' + 'wrapped code '.repeat(22),
      ).join('\n'),
    ],
  ])
    if (!existsSync(c.fixture(name))) writeFileSync(c.fixture(name), text);
  c.program.updateSettings({ theme: 'light', codePreset: 'default' });
  const code = await c.open('appearance-source.js'),
    doc = await c.open('appearance-reading.md'),
    pdf = await c.open('document.pdf');
  await c.check(pdf, 'PDF page ready for isolation check', "!!document.querySelector('.pdf-page')");
  const beforePdf = await c.evaluate<string>(
    pdf,
    "getComputedStyle(document.querySelector('.pdf-page')).backgroundColor",
  );
  const prefs = path.join(app.getPath('userData'), 'preferences.json'),
    win = c.home;
  const setPreset = async (id: string) => {
    await c.evaluate(
      win,
      `(()=>{const s=document.querySelector('#code-preset'); s.value=${JSON.stringify(id)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    await c.check(
      win,
      'preset saved ' + id,
      `document.documentElement.dataset.codePreset===${JSON.stringify(id)}`,
    );
  };
  try {
    await c.check(code, 'source highlighting ready for appearance test', "!!document.querySelector('.tok-kw')");
    await c.check(
      doc,
      'Markdown highlighting ready for appearance test',
      "!!document.querySelector('.markdown .tok-kw')",
    );
    const original = await c.evaluate<string>(code, "getComputedStyle(document.querySelector('.tok-kw')).color");
    await c.click(win, '.settings-button');
    await c.check(
      win,
      'three built-in palettes without custom style editor',
      "document.querySelector('#code-preset')?.options.length===3&&!document.querySelector('.appearance-open,textarea')",
    );
    await setPreset('soft');
    for (const target of [code, doc])
      await c.check(
        target,
        'soft palette updates open source and Markdown code',
        "getComputedStyle(document.querySelector('.tok-kw')).color==='rgb(112, 83, 165)'",
      );
    assert.equal(
      await c.evaluate(pdf, "getComputedStyle(document.querySelector('.pdf-page')).backgroundColor"),
      beforePdf,
    );
    assert.equal(
      await c.evaluate(code, "[...document.querySelectorAll('.line-body')].map(e=>e.textContent).join('\\n')"),
      source,
    );
    await c.click(doc, '.text-search-toggle');
    await c.evaluate(
      doc,
      "(()=>{const e=document.querySelector('.text-search-input');e.value='return';e.dispatchEvent(new Event('input',{bubbles:true}))})()",
    );
    await c.check(
      doc,
      'Markdown search works over customized syntax',
      "!!document.querySelector('.md-current-hit')",
    );
    const text = await c.evaluate<string>(doc, "document.querySelector('.md-current-hit').textContent");
    c.program.updateSettings({ theme: 'dark' });
    await c.check(
      code,
      'soft palette adapts to dark mode',
      "getComputedStyle(document.querySelector('.tok-kw')).color==='rgb(196, 167, 231)'",
    );
    assert.equal(await c.evaluate(doc, "document.querySelector('.md-current-hit').textContent"), text);
    await setPreset('contrast');
    await c.check(
      doc,
      'contrast palette applies to Markdown',
      "getComputedStyle(document.querySelector('.markdown .tok-kw')).color==='rgb(130, 183, 255)'",
    );
    const stored = JSON.parse(readFileSync(prefs, 'utf8'));
    assert.equal(stored.codePreset, 'contrast');
    assert.ok(!('codeAppearance' in stored));
    c.program.updateSettings({ theme: 'light' });
    await setPreset('default');
    await c.check(
      code,
      'reset restores the initial token color',
      `getComputedStyle(document.querySelector('.tok-kw')).color===${JSON.stringify(original)}`,
    );
  } finally {
    for (const target of [code, doc, pdf]) c.close(target);
    await c.evaluate(win, "document.querySelector('[aria-label=关闭设置]')?.click()");
    c.program.updateSettings({ theme: 'light', codePreset: 'default' });
  }
};
export default suite;
