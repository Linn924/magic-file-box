import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Suite } from '../../../../tests/context';

const source = [
  '# 项目进度',
  '',
  '下表汇总各模块的状态与负责人。',
  '',
  '| 序号 | 项目名称 | 优先级 | 负责人 | 开始日期 | 当前进度 | 交付状态 | 备注说明 |',
  '| ---: | :--- | :---: | --- | --- | ---: | --- | --- |',
  '| 01 | 文件预览优化 | 高 | 王小明 | 2026-12-16 | 95.50% | **已完成** | 检查窄窗口和侧边目录开启后的显示效果，确保可以查看完整内容。 |',
  '| 02 | 移动端适配 | 中 | 陈小雨 | 2026-12-17 | 80% | 进行中 | 末列定位 |',
  '',
  '| 类型 | 说明 |',
  '| --- | --- |',
  '| 文本 | 很长的段落，包含多个词组和一段较长的说明。这些内容需要在合适的宽度正常折行，而其他较短的表格列应保持原有宽度。 |',
  '| 代码 | `' + 'build_artifact_'.repeat(10) + 'end` |',
  '',
  '| 编号 | 名称 |',
  '| --- | --- |',
  '| 1 | 示例 |',
  '',
  '文末段落。',
].join('\n');

const suite: Suite = async (c) => {
  const name = 'md-table-columns-v1.md';
  const file = c.fixture(name);
  if (!existsSync(file)) writeFileSync(file, source);
  const digest = () => createHash('sha256').update(readFileSync(file)).digest('hex');
  const original = digest();
  const win = await c.open(name);
  const readable = `(() => {
    const [wide, prose, small] = document.querySelectorAll('.markdown .md-table-scroll');
    const reader = document.querySelector('.text-scroll');
    if (!wide || !prose || !small || reader.scrollWidth > reader.clientWidth + 1) return false;
    const table = wide.querySelector('table');
    const singleLine = cell => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return range.getBoundingClientRect().height <= parseFloat(getComputedStyle(cell).lineHeight) + 1;
    };
    const description = prose.querySelector('td:nth-child(2)');
    return [...table.rows[0].cells].every(singleLine) &&
      [...table.rows[1].cells].slice(0, 7).every(singleLine) &&
      !singleLine(description) && [...prose.querySelectorAll('td')].every(cell => cell.scrollWidth <= cell.clientWidth + 1) &&
      small.scrollWidth <= small.clientWidth && small.querySelector('table').offsetWidth < small.clientWidth;
  })()`;
  try {
    win.unmaximize();
    win.setSize(720, 700);
    await c.click(win, '.md-outline-toggle');
    await c.check(win, 'narrow Markdown tables preserve short labels and wrap long text', readable);
    await c.check(
      win,
      'only the wide table scrolls horizontally, with Markdown alignments intact',
      `(() => {
      const [wide, prose] = document.querySelectorAll('.md-table-scroll');
      const row = wide.querySelector('tbody tr');
      const gaps = cell => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const text = range.getBoundingClientRect(), box = cell.getBoundingClientRect();
        return { left: text.left - box.left, right: box.right - text.right };
      };
      const number = gaps(row.cells[0]), priority = gaps(row.cells[2]);
      return wide.scrollWidth > wide.clientWidth && prose.scrollWidth <= prose.clientWidth &&
        number.left > number.right + 5 && Math.abs(priority.left - priority.right) < 1;
    })()`,
    );
    await c.snapshot(win, 'md-table-narrow');
    await c.click(win, '.text-search-toggle');
    await c.evaluate(
      win,
      `(() => {
      const input = document.querySelector('.text-search-input');
      input.value = '末列定位';
      input.dispatchEvent(new Event('input', {bubbles:true}));
    })()`,
    );
    await c.check(
      win,
      'search reveals the last column inside the table',
      `(() => {
      const hit = document.querySelector('.md-current-hit');
      const box = hit?.closest('.md-table-scroll');
      if (!box?.scrollLeft) return false;
      const cell = hit.getBoundingClientRect(), viewport = box.getBoundingClientRect();
      return cell.left >= viewport.left && cell.right <= viewport.right + 1 && document.querySelector('.text-scroll').scrollLeft === 0;
    })()`,
    );
    await c.click(win, '.search-close');
    await c.evaluate(
      win,
      `(() => {
      const input = document.querySelector('.zoom-control input');
      input.value = '150';
      input.dispatchEvent(new Event('input', {bubbles:true}));
      input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`,
    );
    await c.check(
      win,
      'enlarged Markdown retains readable columns',
      "parseFloat(getComputedStyle(document.querySelector('.markdown')).fontSize) > 22 && " + readable,
    );
    await c.click(win, '.md-outline-toggle');
    win.setSize(1200, 800);
    await c.click(win, '.zoom-control .fit-button');
    await c.check(
      win,
      'wide window removes unnecessary table scrolling',
      `(() => {
      const table = document.querySelector('.md-table-scroll');
      return table.clientWidth >= 900 && table.scrollWidth <= table.clientWidth;
    })()`,
    );
    await c.snapshot(win, 'md-table-wide');
  } finally {
    c.close(win);
    assert.equal(digest(), original);
  }
};
export default suite;
