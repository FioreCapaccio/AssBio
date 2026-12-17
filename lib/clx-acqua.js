// Pagina "Acqua CLX": apre la macchina in rete locale e legge le impostazioni dell'acqua
// dal file di configurazione che si scarica dalla sua interfaccia.
const fs = require('fs');
const path = require('path');

const PARAMETRI = {
  durezza: 'TAP_WATER_HARDNESS_SETPOINT',
  alcalinita: 'TAP_WATER_ALKALINITY_SETPOINT',
  co2: 'TAP_WATER_CO2_SETPOINT',
  conducibilita: 'TAP_WATER_CONDUCTIVITY_MAX_SETPOINT',
  temperatura: 'TAP_WATER_TEMPERATURE_MAX_SETPOINT'
};

function leggiConfig(xml) {
  xml = String(xml || '');
  const primo = (re, testo = xml) => ((re.exec(testo) || [])[1] || '').trim();
  const valori = {};
  for (const [chiave, id] of Object.entries(PARAMETRI)) {
    const v = primo(new RegExp(`<Parameter\\s+Id="${id}"\\s*>\\s*<Value>([^<]*)</Value>`));
    if (v !== '' && Number.isFinite(Number(v))) valori[chiave] = Number(v);
  }
  if (!Object.keys(valori).length) return { ok: false, errore: 'Nel file non ci sono le impostazioni dell\'acqua: serve la configurazione esportata dal CLX.' };
  const sistema = primo(/<System_Information>([\s\S]*?)<\/System_Information>/);
  return {
    ok: true, valori,
    seriale: primo(/<Serial_Number>([^<]*)</, sistema),
    modello: primo(/<Name>([^<]*)</, sistema),
    data: primo(/<Creation_Date>([^<]*)</).slice(0, 10)
  };
}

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

let finestra = null, host = '', consegna = () => {};

// main.js blocca le navigazioni http: questa è l'unica eccezione, solo verso la macchina.
function navigazioneConsentita(contents, url) {
  if (!finestra || finestra.isDestroyed() || contents !== finestra.webContents) return false;
  try { return new URL(url).hostname === host; } catch { return false; }
}

// suConfig riceve l'esito di leggiConfig per ogni file scaricato dalla finestra della macchina.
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
          try { esito = leggiConfig(fs.readFileSync(file, 'utf8')); } catch (e) { esito.errore = e.message; }
        }
        fs.rm(file, { force: true }, () => {});
        consegna(esito);
      });
    });
    finestra = new BrowserWindow({
      width: 1100, height: 820, title: 'CLX - scarica il file di configurazione',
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
  }
  finestra.loadURL(`http://${ip}/`).catch(() => {});
  finestra.show();
  return { ok: true };
}

function chiudi() { if (finestra && !finestra.isDestroyed()) finestra.destroy(); }

module.exports = { leggiConfig, ipLocale, apriClx, navigazioneConsentita, chiudi };
