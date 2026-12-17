// Pagina "Acqua CLX": apre la macchina in rete locale, ne ascolta i valori dal vivo e legge i file che si scaricano.
const fs = require('fs');
const path = require('path');
const { leggiFile, leggiVivo } = require('./clx-dati.js');

// Solo indirizzi di rete locale: per quell'host si accetta il certificato autofirmato della macchina.
function ipLocale(testo) {
  const ip = String(testo || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) return null;
  const p = ip.split('.').map(Number);
  if (p.some(n => n > 255)) return null;
  const locale = p[0] === 10 || p[0] === 127 || (p[0] === 192 && p[1] === 168) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 169 && p[1] === 254);
  return locale ? ip : null;
}

let finestra = null, host = '', consegna = () => {}, pronta = Promise.resolve();

// main.js blocca le navigazioni http: questa è l'unica eccezione, solo verso la macchina.
function navigazioneConsentita(contents, url) {
  if (!finestra || finestra.isDestroyed() || contents !== finestra.webContents) return false;
  try { return new URL(url).hostname === host; } catch { return false; }
}

// Si ascoltano le risposte che l'interfaccia della macchina riceve già da sola: non le si chiede nulla in più.
async function ascolta(wc) {
  const dbg = wc.debugger, attese = new Set();
  dbg.attach('1.3');
  dbg.on('message', async (_e, metodo, p) => {
    if (metodo === 'Network.responseReceived') {
      if (p.response.url.includes('/parametersmanager/getviewparameters')) attese.add(p.requestId);
    } else if (metodo === 'Network.loadingFinished' && attese.delete(p.requestId)) {
      try {
        const { body } = await dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId });
        const letto = leggiVivo(body);
        if (letto) consegna(letto);
      } catch { /* risposta già scartata dal browser: tra un secondo arriva la successiva */ }
    }
  });
  await dbg.sendCommand('Network.enable');
}

// suConfig riceve i valori dal vivo e l'esito di leggiFile per ogni file scaricato dalla finestra della macchina.
function apriClx(indirizzo, suConfig) {
  const ip = ipLocale(indirizzo);
  if (!ip) return { ok: false, errore: 'Inserisci l\'indirizzo IP del CLX in rete locale (es. 192.168.1.69).' };
  const { app, BrowserWindow, session } = require('electron');
  host = ip;
  consegna = suConfig;
  if (!finestra || finestra.isDestroyed()) {
    const s = session.fromPartition('persist:clx-acqua');
    s.setProxy({ mode: 'direct' }).catch(() => {}); // un proxy o una VPN non raggiungono la rete locale
    s.setCertificateVerifyProc((richiesta, esito) => esito(richiesta.hostname === host ? 0 : -3));
    s.removeAllListeners('will-download');
    s.on('will-download', (_e, item) => {
      const file = path.join(app.getPath('temp'), `ivd-clx-${Date.now()}.xml`);
      item.setSavePath(file);
      item.once('done', (_ev, stato) => {
        let esito = { ok: false, errore: 'Scaricamento non riuscito.' };
        if (stato === 'completed') {
          try { esito = leggiFile(fs.readFileSync(file, 'utf8')); } catch (e) { esito.errore = e.message; }
        }
        fs.rm(file, { force: true }, () => {});
        consegna(esito);
      });
    });
    finestra = new BrowserWindow({
      width: 1100, height: 820, title: 'CLX - apri Schema di flusso per i valori dal vivo',
      // come nel visore di rete: l'interfaccia della macchina mescola http e https
      webPreferences: { session: s, sandbox: true, contextIsolation: true, webSecurity: false, allowRunningInsecureContent: true }
    });
    finestra.setMenuBarVisibility(false);
    const wc = finestra.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      if (navigazioneConsentita(wc, url)) wc.loadURL(url).catch(() => {});
      return { action: 'deny' };
    });
    wc.on('did-fail-load', (_e, codice, descrizione, _url, principale) => {
      if (principale && codice !== -3) consegna({ ok: false, errore: `Il CLX non risponde a ${host} (${descrizione}). Controlla indirizzo e rete.` });
    });
    finestra.on('closed', () => consegna({ ok: true, tipo: 'vivo', chiuso: true }));
    // l'ascolto parte su una pagina vuota, prima della macchina, per non perdere le prime risposte
    pronta = wc.loadURL('about:blank').then(() => ascolta(wc)).catch(e => console.error('CLX dal vivo non disponibile:', e.message));
  }
  const w = finestra;
  pronta.then(() => { if (!w.isDestroyed()) return w.loadURL(`http://${ip}/`); }).catch(() => {});
  finestra.show();
  return { ok: true };
}

function chiudi() { if (finestra && !finestra.isDestroyed()) finestra.destroy(); }

module.exports = { ipLocale, apriClx, navigazioneConsentita, chiudi };
