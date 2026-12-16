// npx electron test/rm-compila.test.js
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const { compila } = require('../lib/rm-compila.js');

const pagina = (wo, sn) => `<table><tr><th>Work Order Number</th><td>${wo}</td><th>Work Order Type</th><td>PM</td></tr>
<tr><th>Serial Number</th><td>${sn}</td></tr></table>
<table><tr><td>Pressione pompa</td><td>0-6</td><td><input></td><td><input></td><td><textarea></textarea></td></tr></table>`;
const url = html => 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
const leggi = frame => frame.executeJavaScript('[...document.querySelectorAll("input,textarea")].map(i => i.value)');
const V = { 'Pressione pompa': '1.7' };
const A = { wo: 'WO-111', matricola: 'F9EA00001A' };

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  const carica = html => win.loadURL(url(html));

  await carica(`<iframe src="${url(pagina('WO-111', 'F9EA00001A'))}" width="600" height="300"></iframe>`);
  let r = await compila(win.webContents, V, A);
  assert.strictEqual(r.filled, 1, r.errore);
  assert.deepStrictEqual(await leggi(win.webContents.mainFrame.frames[0]), ['1.7', '1.7', '']);

  for (const [wo, sn] of [['WO-222', 'F9EA00001A'], ['WO-111', 'F9EA00002A']]) {
    await carica(pagina(wo, sn));
    r = await compila(win.webContents, V, A);
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(await leggi(win.webContents.mainFrame), ['', '', '']);
  }

  // un altro WO nascosto nella stessa pagina non va toccato
  await carica(`<div style="display:none">${pagina('WO-222', 'F9EA00002A')}</div>${pagina('WO-111', 'F9EA00001A')}`);
  r = await compila(win.webContents, V, A);
  assert.strictEqual(r.filled, 1, r.errore);
  assert.deepStrictEqual(await leggi(win.webContents.mainFrame), ['', '', '', '1.7', '1.7', '']);

  console.log('OK');
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
