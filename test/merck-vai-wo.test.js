// npx electron test/merck-vai-wo.test.js  — portale finto in locale
const { app, BrowserWindow } = require('electron');
const assert = require('assert');
const http = require('http');
const { vaiAlWo } = require('../lib/merck-vai-wo.js');

const pagina = corpo => `<!doctype html><meta charset="utf-8"><body>${corpo}</body>`;
const dettaglio = wo => pagina(`<p>Work Order Number: ${wo}</p><table><tr><td>Parametro</td><td><input></td></tr></table>`);
const server = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  const u = req.url;
  if (u === '/P/s/elenco') res.end(pagina(`<table><tr><th>WO</th></tr><tr><td><a href="/P/s/ordine/1">WO-111</a></td></tr><tr><td><a href="https://altrosito.invalid/x">WO-444</a></td></tr></table>
    <div id="h"></div><script>setTimeout(() => { document.getElementById('h').attachShadow({mode:'open'}).innerHTML = '<a href="/P/s/ordine/2"><span>WO-222</span></a>'; }, 1500)</script>`));
  else if (u === '/P/s/ordine/1') res.end(dettaglio('WO-111'));
  else if (u === '/P/s/ordine/2') res.end(dettaglio('WO-222'));
  else if (u === '/P/s/ordine/3') res.end(dettaglio('WO-333'));
  else if (u === '/P/s/global-search/WO-333') res.end(pagina('<a href="/P/s/ordine/3">WO-333</a>'));
  else res.end(pagina('niente'));
});

app.whenReady().then(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`, elenco = base + '/P/s/elenco';
  const win = new BrowserWindow({ show: false }), wc = win.webContents;
  await win.loadURL(base + '/home');
  const vai = (wo, o) => vaiAlWo(wc, wo, elenco, { attesa: 4000, ...o });
  try {
    assert.strictEqual((await vai('WO-111')).ok, true);
    assert.strictEqual(wc.getURL(), base + '/P/s/ordine/1');
    assert.strictEqual((await vai('WO-222')).ok, true);          // riga comparsa dopo, dentro uno shadow root
    assert.strictEqual(wc.getURL(), base + '/P/s/ordine/2');
    assert.strictEqual((await vai('WO-333')).ok, true);          // solo dalla ricerca globale
    assert.strictEqual(wc.getURL(), base + '/P/s/ordine/3');
    await wc.executeJavaScript('document.querySelector("input").value = "12.5"');
    assert.strictEqual((await vai('WO-333')).ok, true);          // già aperto: non ricarica, i valori restano
    assert.strictEqual(await wc.executeJavaScript('document.querySelector("input").value'), '12.5');
    assert.strictEqual((await vai('WO-111')).daConfermare, 'WO-333');
    assert.strictEqual(wc.getURL(), base + '/P/s/ordine/3');
    assert.strictEqual((await vai('WO-111', { forza: true })).ok, true);
    assert.strictEqual((await vai('WO-444')).ok, false);         // link verso un altro sito: ignorato
    assert(wc.getURL().startsWith(base));
    assert.strictEqual((await vai('abc')).ok, false);
    console.log('OK');
    app.exit(0);
  } catch (e) { console.log(e); app.exit(1); }
});
