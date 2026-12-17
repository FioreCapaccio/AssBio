// npx electron test/clx-acqua.test.js — lettura della configurazione e download da un finto CLX.
const assert = require('assert');
const http = require('http');
const { app, BrowserWindow } = require('electron');
const clx = require('../lib/clx-acqua.js');

const p = (id, v) => `<Parameter Id="${id}">\n  <Value>${v}</Value>\n</Parameter>`;
const XML = `<?xml version="1.0"?><Export><Header><Document_Information><Creation_Date>2026-01-02T10:00:00+01:00</Creation_Date></Document_Information>
<System_Information><Name>Milli-Q CLX 7080</Name><Serial_Number>F1AA00000A</Serial_Number></System_Information></Header><Data>
${p('TAP_WATER_HARDNESS_SETPOINT', 200)}${p('TAP_WATER_ALKALINITY_SETPOINT', 180)}${p('TAP_WATER_CO2_SETPOINT', 5)}
${p('TAP_WATER_CONDUCTIVITY_MAX_SETPOINT', 400)}${p('TAP_WATER_TEMPERATURE_MAX_SETPOINT', 20)}</Data></Export>`;

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const r = clx.leggiConfig(XML);
  assert.deepStrictEqual(r.valori, { durezza: 200, alcalinita: 180, co2: 5, conducibilita: 400, temperatura: 20 });
  assert.deepStrictEqual([r.seriale, r.modello, r.data], ['F1AA00000A', 'Milli-Q CLX 7080', '2026-01-02']);
  assert.strictEqual(clx.leggiConfig('<Export/>').ok, false);
  assert.strictEqual(clx.ipLocale('http://192.168.1.69/x'), '192.168.1.69');
  for (const no of ['8.8.8.8', 'example.com', '192.168.1.999', '', '172.32.0.1']) assert.strictEqual(clx.ipLocale(no), null, no);

  const server = http.createServer((req, res) => {
    if (req.url === '/config.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml', 'Content-Disposition': 'attachment; filename="config.xml"' });
      return res.end(XML);
    }
    res.end('<a id="giu" href="/config.xml">Configuration</a>');
  });
  await new Promise(ok => server.listen(8080, '127.0.0.1', ok));
  // il finto CLX sta su una porta alta: la finestra si apre sull'host e poi ci si sposta
  let arrivato;
  const esito = new Promise(ok => { arrivato = ok; });
  assert.strictEqual(clx.apriClx('127.0.0.1', e => { if (e.ok) arrivato(e); }).ok, true);
  const win = BrowserWindow.getAllWindows()[0];
  assert.ok(clx.navigazioneConsentita(win.webContents, 'http://127.0.0.1:8080/'));
  assert.ok(!clx.navigazioneConsentita(win.webContents, 'https://example.com/'));
  await new Promise(ok => setTimeout(ok, 500));
  await win.webContents.loadURL('http://127.0.0.1:8080/');
  await win.webContents.executeJavaScript('document.getElementById("giu").click()', true);
  const scaricato = await Promise.race([esito, new Promise((_, no) => setTimeout(() => no(new Error('nessun download')), 10000))]);
  assert.strictEqual(scaricato.valori.alcalinita, 180);
  clx.chiudi();
  server.close();
  console.log('OK');
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
