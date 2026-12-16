import assert from 'node:assert/strict';
import {app,dialog} from 'electron';
import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import path from 'node:path';
import type {Suite} from '../context';
import {fixtureInScope} from '../scope';
import {updateTest} from '../updateDriver';
import {sessionUpdateIdentity} from '../../electron/updates/driver';
import {version} from '../../package.json';
const suite:Suite=async c=>{
  const win=c.home,realDialog=dialog.showMessageBox,originalNotes=updateTest.notes;let choice=1,freeze=false;
  const open=async()=>{if(!await c.evaluate(win,"!!document.querySelector('.settings-panel')"))await c.click(win,'.settings-button');};
  try{
    await open();await c.check(win,'update preference and current version appear in settings',`!!document.querySelector('#check-updates')&&document.querySelector('.update-center header').textContent.includes(${JSON.stringify(version)})`);await c.evaluate(win,"document.querySelector('#check-updates').click()");await c.check(win,'automatic update preference is saved',"!document.querySelector('#check-updates').checked");const settings=JSON.parse(await readFile(path.join(app.getPath('userData'),'preferences.json'),'utf8'));assert.equal(settings.checkUpdatesOnStart,false);assert.ok(!Object.keys(settings).some(k=>/token|url|path|history/i.test(k)));
    const driver=updateTest.instance!;assert.equal(driver.autoDownload,false);assert.equal(driver.autoInstallOnAppQuit,false);assert.equal(driver.allowPrerelease,false);assert.equal(driver.allowDowngrade,false);assert.equal(driver.disableWebInstaller,true);
    updateTest.next=version;await c.click(win,'.settings-panel .update-check');await c.check(win,'manual check shows the current-version result',"document.querySelector('.settings-panel .update-message').textContent.includes('最新版本')");
    await c.click(win,'[aria-label=关闭设置]');await open();await c.check(win,'reopening settings clears the transient latest-version message',"document.querySelector('.settings-panel .update-message').textContent===''");updateTest.next='99.0.0';
    const htmlNotes='<h3>更新内容</h3><ul><li>新增<b>大文件</b>预览 &amp; 搜索</li><li>修复更新说明<br>保留换行</li></ul><script>window.updateXss=true</script><img src="https://example.com/update.png" onerror="window.updateXss=true"><a href="javascript:window.updateXss=true">安全文字</a>';
    const expectedNotes='更新内容\n• 新增大文件预览 & 搜索\n• 修复更新说明\n保留换行\n安全文字';
    updateTest.notes=htmlNotes;
    const checks=updateTest.checks;await c.evaluate(win,"(()=>{window.updateNotices=0;window.localPreview.onUpdateNotice(()=>window.updateNotices++);})()");win.hide();await c.evaluate(win,"Promise.all([window.localPreview.updateAction('check'),window.localPreview.updateAction('check')])");assert.equal(updateTest.checks,checks+1);assert.equal(updateTest.downloads,0);assert.equal(await c.evaluate(win,'window.updateNotices'),0);win.show();await c.check(win,'tray-hidden update notice waits until a ready window is shown','window.updateNotices===1');await c.check(win,'new release is displayed without automatic download or script execution',"document.querySelector('.settings-panel .update-download')&&!window.updateXss&&!document.querySelector('.settings-panel details pre').textContent.includes('<script>')");
    await c.check(win,'HTML release notes keep separate lines without markup or active content',`document.querySelector('.settings-panel details pre').textContent===${JSON.stringify(expectedNotes)}&&!document.querySelector('.settings-panel details pre script,.settings-panel details pre img,.settings-panel details pre a')&&!window.updateXss`);
    await c.evaluate(win,"document.querySelector('.settings-panel details').open=true");
    await c.click(win,'[aria-controls="settings-updates"]');
    await c.check(win,'readable release notes are visible inside the settings viewport',"(()=>{const text=document.querySelector('.settings-panel details pre').getBoundingClientRect(),body=document.querySelector('.settings-content').getBoundingClientRect();return text.top>=body.top&&text.bottom<=body.bottom})()");
    await c.snapshot(win,'updates-readable-notes');
    updateTest.notes='普通更新说明\n第二行 < 3 & > 1';
    await c.evaluate(win,"window.localPreview.updateAction('check')");
    await c.check(win,'plain release notes keep newlines and comparison symbols',`document.querySelector('.settings-panel details pre').textContent===${JSON.stringify(updateTest.notes)}`);
    updateTest.notes=[{version:'99.0.0',note:'<ul><li>新版内容</li></ul>'},{version:'98.0.0',note:'<p>早期修复 &amp; 优化</p>'}];
    await c.click(win,'[aria-label=关闭设置]');
    await c.evaluate(win,"window.localPreview.updateAction('check')");
    await c.check(win,'update notice formats combined version notes as text',"document.querySelector('.update-notice details pre')?.textContent==='• 新版内容\\n\\n早期修复 & 优化'&&!window.updateXss");
    await open();
    await c.check(win,'settings share the readable combined notes',"document.querySelector('.settings-panel details pre')?.textContent==='• 新版内容\\n\\n早期修复 & 优化'");
    updateTest.notes='<ul></ul><script>window.updateXss=true</script>';
    await c.evaluate(win,"window.localPreview.updateAction('check')");
    await c.check(win,'empty or script-only notes hide the empty disclosure',"!document.querySelector('.settings-panel details')&&!window.updateXss");
    updateTest.notes=htmlNotes;
    await c.evaluate(win,"window.localPreview.updateAction('check')");
    updateTest.hold=true;await c.click(win,'.settings-panel .update-download');await c.check(win,'download progress is visible',"document.querySelector('.settings-panel progress')?.value===42");await c.click(win,'.settings-panel .update-cancel');await c.check(win,'cancel download preserves application and allows retry',"!!document.querySelector('.settings-panel .update-download:not(:disabled)')&&!document.querySelector('main').inert");updateTest.hold=false;updateTest.fail=true;await c.click(win,'.settings-panel .update-download');await c.check(win,'corrupt update cannot become installable',"document.querySelector('.settings-panel .update-message').textContent.includes('完整性')&&!document.querySelector('.settings-panel .update-install')");updateTest.fail=false;await c.click(win,'.settings-panel .update-download');await c.check(win,'verified download offers explicit restart',"!!document.querySelector('.settings-panel .update-install')");
    win.unmaximize();win.setSize(720,600);await c.check(win,'update settings remain scrollable in a small window',"(()=>{const r=document.querySelector('.settings-panel').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()");await c.snapshot(win,'updates-small-window');await c.click(win,'[aria-controls="settings-updates"]');await c.check(win,'restart controls fit inside the scrolled settings content',"(()=>{const p=document.querySelector('.settings-content').getBoundingClientRect(),b=document.querySelector('.settings-panel .update-install').getBoundingClientRect();return b.left>=p.left&&b.right<=p.right&&b.top>=p.top&&b.bottom<=p.bottom})()");await c.snapshot(win,'updates-controls-small-window');await c.click(win,'[aria-label=关闭设置]');
    await open();
    const formats=['document.docx','styled.xlsx','presentation.pptx','document.pdf','text.txt','image.png'];for(const name of formats.filter(name=>fixtureInScope(c,name))){const p=await c.open(name);await c.click(p,'.settings-button');await c.check(p,'update settings integrate with '+name,"!!document.querySelector('.settings-panel .update-install')");await c.click(p,'[aria-label=关闭设置]');c.close(p);}
    const preview=await c.open('text.txt');dialog.showMessageBox=(async(_parent,options)=>{assert.equal(options.defaultId,1);freeze=await c.evaluate(preview,"document.querySelector('main').inert");return {response:choice,checkboxChecked:false};}) as typeof realDialog;
    await c.click(win,'.settings-panel .update-install');await c.check(win,'cancel restart resumes every window and keeps downloaded update',"document.querySelector('.settings-panel .update-message').textContent.includes('已取消')&&!document.querySelector('main').inert");assert.equal(freeze,true);assert.equal(updateTest.installs,0);await c.check(preview,'preview resumes after declined restart',"!document.querySelector('main').inert&&document.body.textContent.includes('text.txt')");
    choice=0;updateTest.installerFails=true;await c.click(win,'.settings-panel .update-install');await c.check(win,'installer start failure unlocks and retains current session',"document.querySelector('.settings-panel .update-message').textContent.includes('未启动')&&!document.querySelector('main').inert");assert.equal(updateTest.installs,1);updateTest.installerFails=false;c.close(preview);
    assert.equal(await c.evaluate(win,"window.localPreview.updateAction('arbitrary').then(()=>false,()=>true)"),true);c.pass('update IPC rejects unknown commands');
    // Real updater download and SHA512 checks against localhost; never execute it.
    const bytes=Buffer.from('MZ test-only update payload'),hash=createHash('sha512').update(bytes).digest('base64');let corrupt=false;
    const server=createServer((req,res)=>{if(req.url?.startsWith('/latest.yml')){res.setHeader('Content-Type','text/yaml');res.end(`version: 99.0.0\nfiles:\n  - url: MagicFileBox-Setup-99.0.0-x64.exe\n    size: ${bytes.length}\n    sha512: ${hash}\npath: MagicFileBox-Setup-99.0.0-x64.exe\nsha512: ${hash}\n`);}else if(req.url?.startsWith('/MagicFileBox-Setup-99.0.0-x64.exe')){res.end(corrupt?Buffer.from('bad bytes'):bytes);}else{res.statusCode=404;res.end();}});
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address() as {port:number},root=path.join(app.getPath('userData'),'updater-download');await mkdir(root,{recursive:true});const config=path.join(root,'app-update.yml');await writeFile(config,`provider: generic\nurl: http://127.0.0.1:${address.port}\nupdaterCacheDirName: fixture\n`);
    const adapter={version:'3.3.6',name:'update-fixture',isPackaged:true,appUpdateConfigPath:config,userDataPath:root,baseCachePath:root,whenReady:()=>Promise.resolve(),relaunch:()=>{throw Error('test must not relaunch');},quit:()=>{throw Error('test must not quit');},onQuit:()=>{}};
    try{const real=new updateTest.real(undefined,adapter);sessionUpdateIdentity(real);real.httpExecutor=new (require('electron-updater/out/electronHttpExecutor').ElectronHttpExecutor)();real.logger=null;real.autoDownload=false;real.autoInstallOnAppQuit=false;real.disableDifferentialDownload=true;real.on('error',()=>{});await real.checkForUpdates();const files=await real.downloadUpdate();assert.deepEqual(await readFile(files[0]),bytes);await assert.rejects(stat(path.join(root,'.updaterId')),/ENOENT/);c.pass('real electron-updater validates SHA512 without installing or persisting device identity');
      corrupt=true;const bad=new updateTest.real(undefined,{...adapter,baseCachePath:path.join(root,'corrupt')});sessionUpdateIdentity(bad);bad.httpExecutor=new (require('electron-updater/out/electronHttpExecutor').ElectronHttpExecutor)();bad.logger=null;bad.autoDownload=false;bad.autoInstallOnAppQuit=false;bad.disableDifferentialDownload=true;bad.on('error',()=>{});await bad.checkForUpdates();await assert.rejects(bad.downloadUpdate(),/sha512|checksum/i);c.pass('real updater rejects corrupted download before installation');
    }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
  }finally{updateTest.notes=originalNotes;dialog.showMessageBox=realDialog;c.program.updateSettings({checkUpdatesOnStart:false});if(!win.isDestroyed()){await c.evaluate(win,"document.querySelector('[aria-label=关闭设置]')?.click()");}}
};
export default suite;
