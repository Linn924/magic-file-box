import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import type { Suite } from '../../../../tests/context';
import { evictInactivePreviews } from '../../../../tests/previewPressure';
import { createHash } from 'node:crypto';
export async function checkReading(c: Parameters<Suite>[0]) {
  const name = 'readonly-find-v1.xlsx';
  if (!existsSync(c.fixture(name))) {
    const book = new ExcelJS.Workbook(),
      ws = book.addWorksheet('Data'),
      other = book.addWorksheet("O'Brien");
    ws.getCell('A1').value = 'Alpha';
    ws.getCell('A2').value = 'alpha';
    ws.getCell('B1').value = 'Alpha Alpha';
    ws.getCell('A3').value = 2;
    ws.getCell('A4').value = 3;
    ws.getCell('B3').value = 10;
    ws.getCell('B4').value = 20;
    ws.getCell('B5').value = 'occupied';
    ws.getCell('C1').value = { formula: 'SUM(A3:A4)', result: 99 };
    ws.getCell('C2').value = { formula: 'SUM(A3:A4)', result: 5 };
    ws.getCell('D1').value = 12;
    ws.getCell('D1').numFmt = '0.00';
    ws.getCell('E1').value = '001';
    ws.getCell('F1').value = true;
    ws.getCell('F2').value = { formula: 'TEXT(A3,"0")', result: '2' };
    ws.getCell('G1').value = 'hidden match';
    ws.getColumn(7).hidden = true;
    ws.getCell('C2').numFmt = '@';
    ws.getCell('A650').value = 'remote needle';
    other.getCell('A1').value = 'Label';
    other.getCell('B1').value = 'Group';
    for (const row of [
      ['one', 'X'],
      ['two', 'Y'],
      ['one', 'Y'],
      ['one', 'Y'],
      [null, 'X'],
    ])
      other.addRow(row);
    other.getRow(5).hidden = true;
    writeFileSync(c.fixture(name), Buffer.from(await book.xlsx.writeBuffer()));
  }
  const digest = () =>
    createHash('sha256')
      .update(readFileSync(c.fixture(name)))
      .digest('hex');
  const original = digest();
  const win = await c.open(name);
  const set = async (label: string, value: string) =>
    c.evaluate(
      win,
      `(()=>{const e=document.querySelector('[aria-label='+${JSON.stringify(label)}+']');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}))})()`,
    );
  const query = async (text: string, count: number) => {
    await set('查找内容', text);
    await c.check(
      win,
      'find completed for ' + text,
      `document.querySelector('.excel-find-nav [role=status]')?.textContent.endsWith('/ ${count} 格')&&!document.querySelector('.excel-find-nav [role=status]').textContent.includes('查找中')`,
    );
  };
  try {
    const top = await c.evaluate<number>(win, "document.querySelector('.table-wrap').getBoundingClientRect().top");
    await c.evaluate(
      win,
      "window.dispatchEvent(new KeyboardEvent('keydown',{key:'f',ctrlKey:true,bubbles:true,cancelable:true}))",
    );
    await c.check(
      win,
      'preview Ctrl+F opens a focused independent panel',
      "document.activeElement===document.querySelector('[aria-label=查找内容]')&&!document.querySelector('[aria-label=替换内容]')",
    );
    assert.equal(await c.evaluate(win, "document.querySelector('.table-wrap').getBoundingClientRect().top"), top);
    await query('remote needle', 1);
    await c.click(win, '.excel-find-nav button[title^=下一个]');
    await c.check(
      win,
      'find navigates to a virtualized distant row',
      "document.querySelector('.spreadsheet td[data-address=A650]')?.classList.contains('excel-find-hit')",
    );
    await c.click(win, '.search-close');
    await c.check(
      win,
      'closing find removes highlights and restores entry focus',
      "!document.querySelector('.excel-find-hit')&&document.activeElement===document.querySelector('.excel-find-toggle')",
    );
    await c.click(win, '.excel-find-toggle');
    await query('TRUE', 1);
    await query('99', 1);
    await set('查找位置', 'expression');
    await query('TEXT', 1);
    await set('查找位置', 'display');
    await query('hidden match', 1);
    const beforeExcelResize = await c.evaluate<{ x: number; y: number; inputW: number }>(
      win,
      "(()=>{const h=document.querySelector('.preview-panel-resize-sw').getBoundingClientRect(),i=document.querySelector('[aria-label=查找内容]').getBoundingClientRect();return {x:h.left+h.width/2,y:h.top+h.height/2,inputW:i.width}})()",
    );
    win.webContents.debugger.attach('1.3');
    try {
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: beforeExcelResize.x,
        y: beforeExcelResize.y,
        button: 'left',
        clickCount: 1,
      });
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: beforeExcelResize.x - 100,
        y: beforeExcelResize.y + 60,
        button: 'left',
        buttons: 1,
      });
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: beforeExcelResize.x - 100,
        y: beforeExcelResize.y + 60,
        button: 'left',
        clickCount: 1,
      });
    } finally {
      win.webContents.debugger.detach();
    }
    await c.check(
      win,
      'Excel find panel input widens on resize',
      `document.querySelector('[aria-label=查找内容]').getBoundingClientRect().width>${beforeExcelResize.inputW}+60`,
    );
    await c.click(win, '.excel-find-nav button[title^=下一个]');
    await c.check(
      win,
      'hidden hits report their address without changing layout',
      "document.querySelector('.excel-find-panel p')?.textContent.includes('G1')&&!document.querySelector('th[data-column=\"6\"]')",
    );
    await c.click(win, '.search-close');
    await c.click(win, '.excel-locate-toggle');
    await set('定位单元格', 'A1');
    await c.evaluate(
      win,
      "document.querySelector('.excel-locate-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))",
    );
    await c.check(
      win,
      'return from distant search',
      "!!document.querySelector('.spreadsheet td[data-address=A1]')",
    );
    await c.click(win, '.excel-find-toggle');
    await query('alpha', 3);
    await c.check(
      win,
      'Excel highlights all matched cells lightly and current cell actively',
      "document.querySelectorAll('.spreadsheet td.excel-find-match').length===3 && document.querySelectorAll('.spreadsheet td.excel-find-hit').length===1",
    );
    await c.click(win, '.excel-find-case');
    await c.check(
      win,
      'Excel case-sensitive Aa toggle filters mismatched uppercase hits',
      "document.querySelector('.excel-find-nav [role=status]')?.textContent.endsWith('/ 1 格') && document.querySelectorAll('.spreadsheet td.excel-find-match').length===1",
    );
    await c.click(win, '.excel-find-case');
    win.unmaximize();
    win.setSize(720, 680);
    await c.check(
      win,
      'find panel fits a narrow window',
      "(()=>{const r=document.querySelector('.preview-floating-panel').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()",
    );
    await c.click(win, '.search-close');
    await c.click(win, '.sheets button', "O'Brien");
    await c.evaluate(win, `(()=>{ document.querySelector('td[data-address=A1]').click(); document.querySelector('td[data-address=B3]').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true})); })()`);
    await c.click(win, '.excel-filter-toggle');
    await c.check(win, 'selected range replaces manual address entry', "document.querySelector('.excel-filter small')?.textContent.includes('A1:B3')&&!document.querySelector('[aria-label=筛选范围]')");
    await c.click(win, '.excel-filter input[value="two"]');
    await c.click(win, '.excel-filter button[type=submit]');
    await c.check(win, 'selection excludes only rows inside its bounds', "!document.querySelector('td[data-address=A3]')&&!!document.querySelector('td[data-address=A4]')&&!!document.querySelector('td[data-address=A6]')");
    await c.click(win, '.excel-filter-reset');
    const filter = async (column: string, value: string) => {
      await c.click(win, '.excel-filter-toggle');
      await set('筛选列', column);
      await c.check(
        win,
        'filter value available ' + value,
        `!!document.querySelector('.excel-filter input[value="${value}"]')`,
      );
      await c.click(win, '.excel-filter input[value="' + value + '"]');
      await c.click(win, '.excel-filter button[type=submit]');
      await c.check(win, 'filter applied', "!document.querySelector('.excel-filter')");
    };
    await filter('0', 'two');
    await c.check(
      win,
      'temporary filter keeps blank values and original hidden rows',
      "!!document.querySelector('td[data-address=A6]')&&!document.querySelector('td[data-address=A3],td[data-address=A5]')",
    );
    await filter('1', 'X');
    await c.check(
      win,
      'filter conditions combine across columns',
      "!!document.querySelector('td[data-address=A4]')&&!document.querySelector('td[data-address=A2],td[data-address=A3],td[data-address=A5],td[data-address=A6]')",
    );
    await c.click(win, '.sheets button', 'Data');
    await c.check(
      win,
      'other sheet uses its own visibility and cached results',
      "document.querySelector('td[data-address=C1]')?.textContent==='99'&&!!document.querySelector('td[data-address=A3]')",
    );
    await c.click(win, '.sheets button', "O'Brien");
    await c.evaluate(
      win,
      `(()=>{document.querySelector('td[data-address=A1]').click();document.querySelector('td[data-address=B4]').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));})()`,
    );
    assert.equal(
      await c.evaluate(
        win,
        `(()=>{const data=new DataTransfer();document.body.dispatchEvent(new ClipboardEvent('copy',{clipboardData:data,bubbles:true,cancelable:true}));return data.getData('text/plain')})()`,
      ),
      'Label\tGroup\none\tY',
    );
    const receiver = await c.open('data.json');
    try {
      const id = await c.evaluate<string>(win, "document.querySelector('.preview-tab').dataset.fileId");
      await c.evaluate(
        receiver,
        `(()=>{const data=new DataTransfer();data.setData('application/x-file-preview-tab',${JSON.stringify(id)});document.querySelector('main').dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}));})()`,
      );
      const filtered =
        "!!document.querySelector('td[data-address=A4]')&&!document.querySelector('td[data-address=A2],td[data-address=A3],td[data-address=A5],td[data-address=A6]')&&document.querySelector('.excel-filter-badge')?.textContent.trim()==='2'&&!!document.querySelector('.excel-filter-reset svg')&&!document.querySelector('.excel-filter-reset')?.textContent.trim()";
      await c.check(receiver, 'temporary filter survives window transfer', filtered);
      await c.click(receiver, '.tab .tab-name', 'data.json');
      await evictInactivePreviews(c, receiver);
      await c.click(receiver, '.tab .tab-name', name);
      await c.check(receiver, 'temporary filter survives pressure eviction', filtered);
      await c.click(receiver, '.excel-filter-reset');
      await c.check(
        receiver,
        'clearing a filter preserves hidden rows',
        "!!document.querySelector('td[data-address=A3]')&&!document.querySelector('td[data-address=A5]')",
      );
    } finally {
      c.close(receiver);
    }
  } finally {
    if (!win.isDestroyed()) c.close(win);
    assert.equal(digest(), original);
  }
  const overName = 'readonly-find-20001.csv';
  if (!existsSync(c.fixture(overName))) writeFileSync(c.fixture(overName), 'Mass\n'.repeat(20001));
  const over = await c.open(overName);
  try {
    await c.click(over, '.excel-find-toggle');
    await c.evaluate(
      over,
      "(()=>{const e=document.querySelector('[aria-label=查找内容]');e.value='Mass';e.dispatchEvent(new Event('input',{bubbles:true}))})()",
    );
    await c.check(
      over,
      'over-limit search reports the cap',
      "document.querySelector('.excel-find-panel p')?.textContent.includes('20000')",
    );
    await c.evaluate(
      over,
      "(()=>{const e=document.querySelector('[aria-label=查找内容]');e.value='Mass';e.dispatchEvent(new Event('input',{bubbles:true}));e.value='absent';e.dispatchEvent(new Event('input',{bubbles:true}))})()",
    );
    await c.check(
      over,
      'late search results never overwrite a newer query',
      "document.querySelector('.excel-find-nav [role=status]')?.textContent==='0 / 0 格'",
    );
  } finally {
    c.close(over);
  }
}
