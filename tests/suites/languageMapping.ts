import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import type { Suite } from '../context';

const suite: Suite = async (c) => {
  const home = c.home;
  const original = c.program.settings.get();
  const windows: BrowserWindow[] = [];
  const tempDir = path.resolve('.test-build/lm-e2e');
  mkdirSync(tempDir, { recursive: true });

  const confFile = path.join(tempDir, 'lm-sample.conf');
  const dockerFile = path.join(tempDir, 'Dockerfile');
  const headerFile = path.join(tempDir, 'lm-sample.h');
  const txtJsonFile = path.join(tempDir, 'lm-notes.txt');
  const jsUpgradeFile = path.join(tempDir, 'lm-upgrade.js');
  const pngSingleFile = path.join(tempDir, 'lm-photo.png');
  const pngBroadFile = path.join(tempDir, 'image.png');
  const datFile = path.join(tempDir, 'lm-binary.dat');
  const largeConfFile = path.join(tempDir, 'lm-large.conf');

  writeFileSync(confFile, '[server]\nport = 8080\n# comment\n');
  writeFileSync(dockerFile, '# base\nFROM node:22\n');
  writeFileSync(headerFile, 'class Matrix { public: int size() const; };\n');
  writeFileSync(txtJsonFile, '{"service":"magic-file-box","ok":true}');
  writeFileSync(jsUpgradeFile, 'const answer = 42;\n');
  writeFileSync(pngSingleFile, readFileSync(c.fixture('image.png')));
  writeFileSync(pngBroadFile, readFileSync(c.fixture('image.png')));
  writeFileSync(datFile, Buffer.from('HDR\x00\x01\x02payload\n'));
  writeFileSync(largeConfFile, '[section]\nkey=value\n'.repeat(300_000));

  async function openCustom(filePath: string) {
    const win = await c.program.openPath(filePath);
    windows.push(win);
    await c.check(
      win,
      `loaded ${path.basename(filePath)}`,
      "!!document.querySelector('.preview-tab') && !document.querySelector('.loading')",
    );
    return win;
  }

  try {
    // 1. Settings row + LanguageMappingDialog
    await c.click(home, '.settings-button');
    await c.check(
      home,
      'settings shows clean language mapping row without counts or ellipsis',
      "(() => { const btn = document.querySelector('#language-mapping-manage'); const row = btn?.closest('.setting-row'); return !!btn && btn.textContent.trim() === '管理规则' && row?.querySelector('label')?.textContent.trim() === '语言映射' && !row.textContent.includes('已配置') && !row.textContent.includes('可清理'); })()",
    );
    await c.click(home, '#language-mapping-manage');
    await c.check(home, 'language mapping dialog opens', "!!document.querySelector('.lang-map-dialog')");

    // Reject *.pdf & *.*
    await c.evaluate(
      home,
      `(() => {
        const inp = document.querySelector('.lang-map-pattern-input');
        inp.value = '*.pdf';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('.lang-map-add-btn').click();
      })()`,
    );
    await c.check(
      home,
      'protected format rule is rejected',
      "document.querySelector('.lang-map-banner.is-error')?.textContent.includes('专用格式')",
    );
    await c.evaluate(
      home,
      `(() => {
        const inp = document.querySelector('.lang-map-pattern-input');
        inp.value = '*.*';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('.lang-map-add-btn').click();
      })()`,
    );
    await c.check(
      home,
      'catch-all *.* rule is rejected',
      "document.querySelector('.lang-map-banner.is-error')?.textContent.includes('全匹配')",
    );

    // Add *.conf -> ini, Dockerfile -> bash, *.h -> cpp
    for (const [pattern, lang] of [
      ['*.conf', 'ini'],
      ['Dockerfile', 'bash'],
      ['*.h', 'cpp'],
    ] as const) {
      await c.evaluate(
        home,
        `(() => {
          const inp = document.querySelector('.lang-map-pattern-input');
          const sel = document.querySelector('.lang-map-add-row select');
          inp.value = ${JSON.stringify(pattern)};
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          sel.value = ${JSON.stringify(lang)};
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          document.querySelector('.lang-map-add-btn').click();
        })()`,
      );
    }
    await c.check(
      home,
      'three rules added to configured list',
      "document.querySelectorAll('.lang-map-row').length === 3",
    );

    // Search filter & reorder disabled while searching
    await c.evaluate(
      home,
      `(() => {
        const s = document.querySelector('.lang-map-search-input');
        s.value = 'Shell';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      })()`,
    );
    await c.check(
      home,
      'search filters configured rules and disables reorder',
      "document.querySelectorAll('.lang-map-row').length === 1 && document.querySelector('.lang-map-row').textContent.includes('Dockerfile') && document.querySelector('.lang-map-row-actions button').disabled",
    );
    await c.click(home, '.lang-map-search-clear');
    await c.check(home, 'clearing search restores all rules', "document.querySelectorAll('.lang-map-row').length === 3");

    // No focus outline on dialog inputs/buttons
    await c.check(
      home,
      'dialog inputs and buttons omit focus outline',
      "(() => { const inp = document.querySelector('.lang-map-pattern-input'); const btn = document.querySelector('.lang-map-add-btn'); inp.focus(); const a = getComputedStyle(inp).outlineStyle; btn.focus(); const b = getComputedStyle(btn).outlineStyle; return a === 'none' && b === 'none'; })()",
    );

    // Escape closes only LanguageMappingDialog, leaving Settings open
    home.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    home.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await c.check(
      home,
      'Escape closes only language mapping dialog while settings remains open',
      "!document.querySelector('.lang-map-dialog') && !!document.querySelector('.settings-panel')",
    );
    await c.click(home, '[aria-label="关闭设置"]');

    // 2. Open mapped files (.conf, extensionless Dockerfile, overridden .h)
    const confWin = await openCustom(confFile);
    await c.check(
      confWin,
      'mapped .conf opens with INI badge and syntax tokens',
      "document.querySelector('.idbar .badge')?.innerText.trim() === 'INI' && !!document.querySelector('.tok-key,.tok-cmt')",
    );
    await c.check(
      confWin,
      'toolbar language button omits focus outline',
      "(() => { const b = document.querySelector('.text-lang-toggle'); b.focus(); return getComputedStyle(b).outlineStyle === 'none'; })()",
    );
    c.close(confWin);

    const dockerWin = await openCustom(dockerFile);
    await c.check(
      dockerWin,
      'extensionless Dockerfile opens with Shell badge',
      "document.querySelector('.idbar .badge')?.innerText.trim() === 'Shell'",
    );
    c.close(dockerWin);

    const headerWin = await openCustom(headerFile);
    await c.check(
      headerWin,
      'intentional *.h -> C++ override shows C++ badge and no upgrade notice',
      "document.querySelector('.idbar .badge')?.innerText.trim() === 'C++' && !document.querySelector('.preview-notice')",
    );
    c.close(headerWin);

    // 3. Toolbar LanguagePopover temporary switch & restore
    const txtWin = await openCustom(txtJsonFile);
    await c.click(txtWin, '.text-lang-toggle');
    await c.check(txtWin, 'language popover opens', "!!document.querySelector('.text-lang-popover')");
    await c.evaluate(
      txtWin,
      `(() => {
        const s = document.querySelector('.text-lang-pop-search');
        s.value = 'json';
        s.dispatchEvent(new Event('input', { bubbles: true }));
      })()`,
    );
    await c.click(txtWin, '.text-lang-opt');
    await c.check(
      txtWin,
      'switching .txt to JSON formats JSON, shows tokens, and marks temporary',
      "!!document.querySelector('.text-lang-toggle.is-temp') && document.querySelector('.idbar .badge')?.innerText.trim() === 'JSON' && !!document.querySelector('.tok-key') && document.querySelectorAll('.text-line').length === 4",
    );
    await c.click(txtWin, '.text-lang-toggle');
    await c.click(txtWin, '.text-lang-pop-foot button');
    await c.check(
      txtWin,
      'restore default reverts .txt back to plain text',
      "!document.querySelector('.text-lang-toggle.is-temp') && !document.querySelector('.tok-key')",
    );
    c.close(txtWin);

    // 4. Future-upgrade native-support notices
    c.program.updateSettings({
      languageMappings: [
        { pattern: '*.js', lang: 'plain', overrodeBuiltinOnCreate: false },
        { pattern: '*.png', lang: 'plain', overrodeBuiltinOnCreate: false },
        { pattern: 'image.*', lang: 'ini', overrodeBuiltinOnCreate: false },
        { pattern: '*.dat', lang: 'plain', overrodeBuiltinOnCreate: false },
        { pattern: '*.conf', lang: 'ini', overrodeBuiltinOnCreate: false },
      ],
    });

    const jsWin = await openCustom(jsUpgradeFile);
    await c.check(
      jsWin,
      'text upgrade notice shows delete-and-use-native button in lower-right',
      "document.querySelector('.preview-notice')?.textContent.includes('JavaScript') && [...document.querySelectorAll('.preview-notice-actions button')].some(b => b.textContent.trim() === '删除映射并改用原生支持')",
    );
    await c.click(jsWin, '.preview-notice-actions button', '删除映射并改用原生支持');
    await c.check(
      jsWin,
      'deleting obsolete text rule switches immediately to native JavaScript highlight',
      "!document.querySelector('.preview-notice') && document.querySelector('.idbar .badge')?.innerText.trim() === 'JavaScript' && !!document.querySelector('.tok-kw')",
    );
    c.close(jsWin);

    const pngWin = await openCustom(pngSingleFile);
    await c.check(
      pngWin,
      'dedicated single-extension notice allows safe deletion while staying in Image viewer',
      "document.querySelector('.idbar .badge')?.innerText.trim() === 'PNG' && [...document.querySelectorAll('.preview-notice-actions button')].some(b => b.textContent.trim() === '删除该映射')",
    );
    await c.click(pngWin, '.preview-notice-actions button', '删除该映射');
    await c.check(pngWin, 'dedicated single-extension rule deleted', "!document.querySelector('.preview-notice')");
    c.close(pngWin);

    const broadWin = await openCustom(pngBroadFile);
    await c.check(
      broadWin,
      'broad wildcard notice avoids auto-delete and offers rule management',
      "document.querySelector('.idbar .badge')?.innerText.trim() === 'PNG' && [...document.querySelectorAll('.preview-notice-actions button')].some(b => b.textContent.trim() === '打开规则管理')",
    );
    c.close(broadWin);

    // 5. Binary notice on mapped .dat
    const datWin = await openCustom(datFile);
    await c.check(
      datWin,
      'mapped binary-like .dat shows binary warning notice',
      "document.querySelector('.preview-notice')?.textContent.includes('二进制内容')",
    );
    c.close(datWin);

    // 6. Large (>4 MiB) mapped .conf uses chunked mode without LanguagePopover
    const largeWin = await openCustom(largeConfFile);
    await c.check(
      largeWin,
      'large mapped file hides temporary language toggle and opens in chunked mode',
      "!!document.querySelector('.record-table,.text-code,.preview-body') && !document.querySelector('.text-lang-toggle')",
    );
    c.close(largeWin);

    await c.pause(150);
    const stats = c.program.previewResourceStats();
    assert.equal(stats.sourceSessions, 0);
    assert.equal(stats.sourceHandles, 0);
  } finally {
    for (const win of windows) if (!win.isDestroyed()) c.close(win);
    c.program.updateSettings(original);
    rmSync(tempDir, { recursive: true, force: true });
  }
};

export default suite;
