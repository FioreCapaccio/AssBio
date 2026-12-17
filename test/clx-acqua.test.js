// npx electron test/clx-acqua.test.js — lettura della configurazione e download da un finto CLX.
const assert = require('assert');
const http = require('http');
const { app, BrowserWindow } = require('electron');
const clx = require('../lib/clx-acqua.js');
const dati = require('../lib/clx-dati.js');

const p = (id, v) => `<Parameter Id="${id}">\n  <Value>${v}</Value>\n</Parameter>`;
const XML = `<?xml version="1.0"?><Export><Header><Document_Information><Creation_Date>2026-01-02T10:00:00+01:00</Creation_Date></Document_Information>
<System_Information><Name>Milli-Q CLX 7080</Name><Serial_Number>F1AA00000A</Serial_Number></System_Information></Header><Data>
${p('TAP_WATER_HARDNESS_SETPOINT', 200)}${p('TAP_WATER_ALKALINITY_SETPOINT', 180)}${p('TAP_WATER_CO2_SETPOINT', 5)}
${p('TAP_WATER_CONDUCTIVITY_MAX_SETPOINT', 400)}${p('TAP_WATER_TEMPERATURE_MAX_SETPOINT', 20)}</Data></Export>`;

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const r = dati.leggiFile(XML);
  assert.deepStrictEqual(r.valori, { durezza: 200, alcalinita: 180, co2: 5, conducibilita: 400, temperatura: 20 });
  assert.deepStrictEqual([r.tipo, r.seriale, r.modello, r.data], ['config', 'F1AA00000A', 'Milli-Q CLX 7080', '2026-01-02']);
  assert.strictEqual(dati.leggiFile('<Export/>').ok, false);

  const riga = (data, nome, media) => `<Measurement Id="1" Date="${data}" Name="${nome}" Sample_Count="2"><Values Unit="x"><Minimum>1</Minimum><Average>${media}</Average><Maximum>9</Maximum></Values></Measurement>`;
  const MIS = `<Export Type="DailyMeasurements"><System_Information><Name>CLX</Name><Serial_Number>F1AA00000A</Serial_Number></System_Information>
    ${riga('2026-01-01', 'Conduttività TC alimentazione acqua di rete', 300)}${riga('2026-01-03', 'Conduttività TC alimentazione acqua di rete', 347)}
    ${riga('2999-01-01', 'Conduttività TC alimentazione acqua di rete', 999)}${riga('2026-01-03', 'Conduttività NTC alimentazione acqua di rete', 223)}
    ${riga('2026-01-03', 'Temperatura alimentazione RO', 14.5)}${riga('2026-01-03', 'Recupero RO', 45)}</Export>`;
  const m = dati.leggiFile(MIS);
  assert.deepStrictEqual([m.tipo, m.valori, m.fonte, m.data], ['misure', { conducibilita: 347, temperatura: 14.5, recupero: 45 }, 'acqua di rete', '2026-01-03']);
  const inglese = dati.leggiFile(`<Export Type="DailyMeasurements">${riga('2026-01-01', 'RO feed TC Conductivity', 500)}</Export>`);
  assert.deepStrictEqual([inglese.valori.conducibilita, inglese.fonte], [500, 'alimentazione RO']);
  const vivo = dati.leggiVivo(JSON.stringify({ TAP_FEED_CONDUCTIVITY_TC_REC_VALUE: '347.5', RO_TEMPERATURE_REC_VALUE: { value: '14,5' }, RO_RECOVERY_INSTANT_VALUE: '0' }));
  assert.deepStrictEqual(dati.daVivo(vivo.valori), { conducibilita: 347.5, temperatura: 14.5 });
  assert.deepStrictEqual(dati.leggiVivo('[]').valori, {});
  assert.strictEqual(dati.leggiVivo('<html>'), null);

  assert.strictEqual(clx.ipLocale('http://192.168.1.69/x'), '192.168.1.69');
  for (const no of ['8.8.8.8', 'example.com', '192.168.1.999', '', '172.32.0.1']) assert.strictEqual(clx.ipLocale(no), null, no);

  const server = http.createServer((req, res) => {
    if (req.url === '/config.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml', 'Content-Disposition': 'attachment; filename="config.xml"' });
      return res.end(XML);
    }
    if (req.url === '/applications/parametersmanager/getviewparameters') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ TAP_FEED_CONDUCTIVITY_TC_REC_VALUE: '321', PRODUCT_SERIAL_NUMBER: 'F1AA00000A' }));
    }
    res.end('<a id="giu" href="/config.xml">Configuration</a>');
  });
  await new Promise(ok => server.listen(8080, '127.0.0.1', ok));
  // il finto CLX sta su una porta alta: la finestra si apre sull'host e poi ci si sposta
  let arrivato, letto;
  const esito = new Promise(ok => { arrivato = ok; });
  const dalVivo = new Promise(ok => { letto = ok; });
  assert.strictEqual(clx.apriClx('127.0.0.1', e => { if (e.ok) (e.tipo === 'vivo' ? letto : arrivato)(e); }).ok, true);
  const win = BrowserWindow.getAllWindows()[0];
  assert.ok(clx.navigazioneConsentita(win.webContents, 'http://127.0.0.1:8080/'));
  assert.ok(!clx.navigazioneConsentita(win.webContents, 'https://example.com/'));
  await new Promise(ok => setTimeout(ok, 500));
  await win.webContents.loadURL('http://127.0.0.1:8080/');
  // la pagina chiede i parametri come fa l'interfaccia del CLX: la risposta deve arrivare da sola
  await win.webContents.executeJavaScript("const x = new XMLHttpRequest(); x.open('POST', '/applications/parametersmanager/getviewparameters'); x.send();");
  const vivoLetto = await Promise.race([dalVivo, new Promise((_, no) => setTimeout(() => no(new Error('nessun dato dal vivo')), 10000))]);
  assert.deepStrictEqual([vivoLetto.valori.condRete, vivoLetto.seriale], [321, 'F1AA00000A']);
  await win.webContents.executeJavaScript('document.getElementById("giu").click()', true);
  const scaricato = await Promise.race([esito, new Promise((_, no) => setTimeout(() => no(new Error('nessun download')), 10000))]);
  assert.strictEqual(scaricato.valori.alcalinita, 180);
  clx.chiudi();
  server.close();
  console.log('OK');
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
