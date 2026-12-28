// Lettura delle schermate "Misure" del CLX: elenco di righe "etichetta valore unità" sotto un titolo.
// Puro (nessuna libreria): riceve le righe di più passaggi OCR e vota.
const { fixSerial } = typeof require === 'function' ? require('./ocr.js') : window.ocrCLX; // nel browser (iPad) ocr.js è già caricato

// chiave, etichetta (solo lettere), decimali mostrati dal display, intervallo plausibile
// "cond", "temp" e "res" senza specifica dipendono dalla pagina (acqua di rete o distribuzione)
const ETICHETTE = [
  ['cond', 'conducibilita', 0, [30, 3000]],
  ['temp', 'temperatura', 1, [2, 45]],
  ['res', 'resistivita', 1, [0, 20]],
  ['feedP', 'pressioneacquadirete', 1, [.3, 10]],
  ['cfCond', 'conducibilitaalimentazionero', 0, [30, 3000]],
  ['cfTemp', 'temperaturaalimentazionero', 1, [2, 45]],
  ['rej', 'reiezionero', 1, [40, 100]],
  ['permCond', 'conducibilitapermeato', 1, [.2, 500]],
  ['permTemp', 'temperaturapermeato', 1, [2, 45]],
  ['pinP', 'pressionealimpomparo', 1, [0, 10]],
  ['vRecirc', 'aperturavalvoladiricircolomotorizzata', 0, [5, 100]],
  ['pumpQ', 'portatapomparo', 0, [100, 900]],
  ['permK', 'permeabilitaro', 1, [1, 80]],
  ['roP', 'pressionero', 1, [1, 20]],
  ['recRO', 'recuperoro', 1, [20, 90]],
  ['vDrain', 'aperturavalvoladiscaricomotorizzata', 0, [5, 100]],
  ['drainQ', 'portatascaricoro', 0, [20, 600]],
  ['permQ', 'portatapermeato', 0, [20, 500]],
  ['ediRes', 'resistivitaprodottoelix', 1, [0, 20]],
  ['ediTemp', 'temperaturaprodottoelix', 1, [2, 45]],
  ['ediDP', 'deltapdelledi', 3, [0, 6]],
  ['ediRec', 'recuperodelledi', 1, [30, 100]],
  ['ediProd', 'flussoprodottodelledi', 0, [10, 400]],
  ['pumpI', 'correntepomparo', 0, [300, 5000]],
  ['V', 'tensioneedicanale', 0, [0, 600]],
  ['I', 'correnteedicanale', 0, [0, 900]],
  ['tankL', 'livelloserbatoio', 0, [0, 400]],
  ['distP', 'pressionedistribuzione', 1, [0, 8]],
  ['distPumpI', 'correntepompadistribuzione', 0, [300, 8000]]
];

const lettere = s => s.normalize('NFD').toLowerCase().replace(/[^a-z]/g, '');
function lev(a, b) {
  const m = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    let p = m[0]; m[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = m[j]; m[j] = Math.min(m[j] + 1, m[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; }
  }
  return m[b.length];
}

// etichetta più vicina a quella letta (in testa può esserci qualche segno spurio)
function etichetta(letta) {
  let migliore = null;
  for (const e of ETICHETTE) {
    const nome = e[1], tolleranza = Math.floor(nome.length / 6);
    for (let salta = 0; salta <= 3; salta++) {
      const d = lev(letta.slice(salta), nome);
      if (d <= tolleranza && (!migliore || d < migliore.d || (d === migliore.d && nome.length > migliore.e[1].length))) migliore = { e, d };
    }
  }
  return migliore && migliore.e;
}

// una riga -> { chiave, v } oppure null
function leggiRiga(testo) {
  for (const m of testo.matchAll(/\d+(?:[.,]\d+)?/g)) {
    let prima = testo.slice(0, m.index), canale = '';
    const c = prima.match(/^(.*canale)\s*\D?\s*$/i);
    if (c) continue;                       // è il numero del canale, non il valore
    const n = prima.match(/^(.*canale)\D{0,3}([123])\D*$/i);
    if (n) { prima = n[1]; canale = n[2]; }
    const e = etichetta(lettere(prima));
    if (!e) continue;
    const [chiave, , decimali, [min, max]] = e;
    // "20]" è un 201 con l'ultima cifra letta come segno: il numero è troncato
    if (/^[\[\](){}|!\\Il]/.test(testo.slice(m.index + m[0].length))) return null;
    const testoNumero = m[0].replace(',', '.'), v = parseFloat(testoNumero);
    // il display mostra sempre lo stesso numero di decimali: se non torna, la cifra è stata letta male
    if ((testoNumero.split('.')[1] || '').length !== decimali || v < min || v > max) return null;
    if (chiave === 'V' || chiave === 'I') return canale ? { chiave: `ch${canale}${chiave}`, v, parola: m[0] } : null;
    return { chiave, v: chiave === 'pumpI' || chiave === 'distPumpI' ? v / 1000 : v, parola: m[0] };
  }
  return null;
}

const eSchermataMisure = righe => /misure\s*(idraulich|elettrich)|sensori\s*misura|schermata\W+misure/i.test(righe.map(r => r.t).join('\n'));

// passaggi = [[{ t: testo della riga, w: [[parola, confidenza], ...] }]] -> { serial, fields }
function vota(passaggi) {
  const voti = new Map(), seriali = new Map();
  for (const righe of passaggi) {
    const visti = new Set();
    // matricola: dal titolo "<matricola> - Schermata", altrimenti la sigla F... nelle prime righe
    const s = righe.map(r => r.t.match(/\b([A-Z0-9]{9,11})\b\s*-\s*Scherm/i)).find(Boolean) || righe.slice(0, 4).map(r => r.t.match(/\b(F[A-Z0-9]{9})\b/)).find(Boolean);
    // una sigla che non ha il formato di una matricola è una lettura sbagliata: farebbe scattare il blocco "altro strumento"
    const k = s && fixSerial(s[1]);
    if (/^F\d[A-Z]{2}\d{5}[A-Z]$/.test(k)) seriali.set(k, (seriali.get(k) || 0) + 1);
    for (const r of righe) {
      const x = leggiRiga(r.t);
      if (!x || visti.has(x.chiave)) continue;
      visti.add(x.chiave);
      const parola = (r.w || []).find(w => w[0].includes(x.parola));
      const c = voti.get(x.chiave) || voti.set(x.chiave, new Map()).get(x.chiave);
      const prima = c.get(x.v) || { n: 0, conf: 0 };
      c.set(x.v, { n: prima.n + 1, conf: prima.conf + (parola ? parola[1] : 50) });
    }
  }
  const esito = {};
  for (const [k, c] of voti) {
    const [primo, secondo] = [...c.entries()].sort((a, b) => b[1].conf - a[1].conf);
    const [v, { n, conf }] = primo;
    // dubbio: un solo passaggio l'ha visto, confidenza bassa, o un altro valore ha quasi gli stessi voti
    const low = n < 2 || conf / n < 60 || (!!secondo && secondo[1].conf * 2 >= conf);
    esito[k] = { v, low, why: low ? (secondo ? `letto anche ${secondo[0]}` : 'lettura incerta') : undefined };
  }
  // le etichette generiche valgono per la pagina da cui vengono
  const fields = {};
  const nome = esito.cond ? { cond: 'tapCond', temp: 'tapTemp' } : esito.res ? { res: 'distRes', temp: 'distTemp' } : {};
  for (const [k, f] of Object.entries(esito)) {
    if (nome[k]) fields[nome[k]] = f;
    else if (!['cond', 'temp', 'res'].includes(k)) fields[k] = f;
  }
  const serial = [...seriali].sort((a, b) => b[1] - a[1])[0];
  // la matricola vale solo se due passaggi la leggono uguale: le letture isolate sono quasi sempre storpiate
  return { serial: serial && serial[1] >= 2 ? serial[0] : null, fields };
}

if (typeof module !== 'undefined') module.exports = { leggiRiga, vota, eSchermataMisure };
if (typeof window !== 'undefined') window.rmMisure = { leggiRiga, vota, eSchermataMisure };
