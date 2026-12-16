// Lettura a più passaggi delle foto del display CLX: porting di quella del CLX-Emulator, con Jimp al posto del canvas.
// Ogni foto si legge a tre ingrandimenti, vince il valore su cui concordano di più e i dubbi si rileggono sul ritaglio.
const fs = require('fs');
const ocr = require('./ocr.js');
const misure = require('./rm-misure.js');

const SCALE = [0.6, 1, 1.5];

async function decodifica(file) {
  const Jimp = require('jimp');
  if (!/\.(heic|heif)$/i.test(file)) return Jimp.read(file);
  // Le foto iPhone non sono lette da Jimp: prima si decodificano in pixel grezzi.
  const { width, height, data } = await require('heic-decode')({ buffer: await fs.promises.readFile(file) });
  return new Jimp({ data: Buffer.from(data.buffer, data.byteOffset, data.byteLength), width, height });
}

// foto -> grigi larghi 2200 px con contrasto stirato (stessa preparazione dei test del CLX-Emulator).
// Con ROSSO si legge solo quel canale: i valori azzurri delle schermate "Misure" diventano scuri come le etichette.
const GRIGIO = [.299, .587, .114], ROSSO = [1, 0, 0];
async function prepara(sorgente, peso = GRIGIO, larghezza = 2200) {
  const Jimp = require('jimp');
  const img = sorgente.clone().resize(larghezza, Jimp.AUTO);
  const { width: W, height: H, data } = img.bitmap;
  const g = new Uint8Array(W * H), hist = new Array(256).fill(0);
  for (let j = 0; j < g.length; j++) {
    const i = j * 4;
    g[j] = data[i] * peso[0] + data[i + 1] * peso[1] + data[i + 2] * peso[2];
    hist[g[j]]++;
  }
  const taglio = W * H * .005;
  let lo = 0, hi = 255;
  for (let i = 0, n = 0; i < 256; i++) if ((n += hist[i]) >= taglio) { lo = i; break; }
  for (let i = 255, n = 0; i >= 0; i--) if ((n += hist[i]) >= taglio) { hi = i; break; }
  const k = 255 / Math.max(1, hi - lo);
  for (let j = 0; j < g.length; j++) g[j] = Math.max(0, Math.min(255, (g[j] - lo) * k));
  return { W, H, g };
}

// Tesseract legge il PGM: evita di comprimere in PNG ogni passaggio
const pgm = (g, w, h) => Buffer.concat([Buffer.from(`P5\n${w} ${h}\n255\n`), g]);

function scala({ W, H, g }, sc) {
  if (sc === 1) return pgm(g, W, H);
  const Jimp = require('jimp');
  const rgba = Buffer.alloc(W * H * 4, 255);
  for (let j = 0; j < g.length; j++) rgba[j * 4] = rgba[j * 4 + 1] = rgba[j * 4 + 2] = g[j];
  const { width, height, data } = new Jimp({ data: rgba, width: W, height: H }).resize(Math.round(W * sc), Math.round(H * sc)).bitmap;
  const out = Buffer.alloc(width * height);
  for (let j = 0; j < out.length; j++) out[j] = data[j * 4];
  return pgm(out, width, height);
}

function otsu(a) {
  const h = new Array(256).fill(0);
  for (const v of a) h[v]++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * h[i];
  let sb = 0, wb = 0, best = 0, th = 128;
  for (let i = 0; i < 256; i++) {
    wb += h[i];
    if (!wb) continue;
    const wf = a.length - wb;
    if (!wf) break;
    sb += i * h[i];
    const mb = sb / wb, mf = (sum - sb) / wf, v = wb * wf * (mb - mf) * (mb - mf);
    if (v > best) { best = v; th = i; }
  }
  return th;
}

function motore(worker, img, sc) {
  return {
    async words() {
      await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '', preserve_interword_spaces: '1' });
      const { data } = await worker.recognize(scala(img, sc));
      return data.words.map(w => ({ text: w.text, x0: w.bbox.x0 / sc, y0: w.bbox.y0 / sc, x1: w.bbox.x1 / sc, y1: w.bbox.y1 / sc, conf: w.confidence }));
    },
    // rilettura di un ritaglio ingrandito 3x, solo cifre, con tre soglie
    async digits(b) {
      const left = Math.max(0, Math.round(b.x0)), top = Math.max(0, Math.round(b.y0));
      const w = Math.min(img.W - left, Math.round(b.x1 - b.x0)), h = Math.min(img.H - top, Math.round(b.y1 - b.y0));
      if (w < 24 || h < 16) return [];
      const crop = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) crop.set(img.g.subarray((top + y) * img.W + left, (top + y) * img.W + left + w), y * w);
      const T = otsu(crop), S = 3, P = 20, cw = w * S + 2 * P, ch = h * S + 2 * P, out = [];
      await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789.,%LhbarVAmCSuM/ -' });
      for (const th of [T, T - 25, T + 25]) {
        const big = Buffer.alloc(cw * ch, 255);
        for (let y = 0; y < h * S; y++) for (let x = 0; x < w * S; x++) {
          if (crop[Math.floor(y / S) * w + Math.floor(x / S)] <= th) big[(y + P) * cw + x + P] = 0;
        }
        const { data } = await worker.recognize(pgm(big, cw, ch));
        if (data.text.trim()) out.push(data.text.trim());
      }
      return out;
    }
  };
}

let _workers = null;
async function workers(langDir) {
  if (_workers) return _workers;
  const Tesseract = require('tesseract.js');
  // In Electron tesseract.js tratta i percorsi locali come URL e fallisce: la lingua va letta come "cache".
  // Senza errorHandler l'errore del worker diventa un'eccezione non gestita del main.
  _workers = await Promise.all(SCALE.map(() => new Promise((resolve, reject) => {
    Tesseract.createWorker('ita', 1, { cachePath: langDir, cacheMethod: 'readOnly', errorHandler: reject }).then(resolve, reject);
  })));
  return _workers;
}

// unione tra foto: una lettura sicura batte una incerta; due sicure diverse diventano un dubbio
function unisci(vals, campi) {
  for (const [k, f] of Object.entries(campi)) {
    const cur = vals[k];
    if (!cur || (cur.low && !f.low)) vals[k] = { v: f.v, low: f.low, why: f.why };
    else if (cur.v !== f.v && (!f.low || cur.low)) { cur.low = true; cur.why = `letture diverse tra foto (${cur.v} / ${f.v})`; }
  }
  return vals;
}

// righe di testo di una preparazione, per le schermate "Misure"
async function righe(worker, img, psm) {
  await worker.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: '', preserve_interword_spaces: '1' });
  const { data } = await worker.recognize(pgm(img.g, img.W, img.H));
  return data.lines.map(l => ({ t: l.text.trim(), w: l.words.map(x => [x.text, x.confidence, x.bbox.x0, x.bbox.y0]) }));
}

// Il riquadro dell'elenco, ritagliato dalla foto originale a partire dal titolo: le cifre diventano più grandi.
// Le misure sono in pixel della preparazione larga 2200.
async function riquadro(src, primo) {
  const titolo = primo.flatMap(r => r.w).find(w => /misur|sensor/i.test(w[0]) && w[0] === w[0].toUpperCase());
  if (!titolo) return null;
  const k = src.bitmap.width / 2200;
  const x = Math.max(0, Math.round((titolo[2] - 50) * k)), y = Math.max(0, Math.round((titolo[3] - 90) * k));
  const taglio = src.clone().crop(x, y, Math.min(src.bitmap.width - x, Math.round(920 * k)), Math.min(src.bitmap.height - y, Math.round(620 * k)));
  return prepara(taglio, ROSSO, 1800);
}

// le schermate "Misure" sono un elenco di righe e hanno un lettore dedicato; il resto va al lettore dello schema
async function leggiFoto(file, langDir) {
  const w = await workers(langDir), src = await decodifica(file);
  const img = await prepara(src), primo = await righe(w[0], img, '6');
  if (misure.eSchermataMisure(primo)) {
    const rossa = await prepara(src, ROSSO), taglio = await riquadro(src, primo);
    return misure.vota([primo, ...await Promise.all([
      righe(w[0], rossa, '4'), righe(w[1], img, '11'), ...(taglio ? [righe(w[2], taglio, '6')] : [])
    ])]);
  }
  return ocr.readPhoto(SCALE.map((sc, i) => motore(w[i], img, sc)), { parallel: true });
}

// una analisi alla volta: i worker sono condivisi e i parametri di una si mescolerebbero con l'altra
let coda = Promise.resolve();
function analizza(files, langDir, progresso) {
  const giro = coda.then(async () => {
    const vals = {}, seriali = new Set();
    for (let i = 0; i < files.length; i++) {
      progresso(i + 1, files.length);
      const r = await leggiFoto(files[i], langDir);
      if (r.serial) seriali.add(r.serial);
      unisci(vals, r.fields);
    }
    ocr.crossCheck(vals);
    // il controllo dà la colpa al recupero, ma può essere sbagliata una portata (91 letto 9): segnalare anche quelle
    if (vals.recRO && vals.recRO.excl && /portate/.test(vals.recRO.why)) {
      for (const k of ['permQ', 'drainQ']) Object.assign(vals[k], { low: true, why: vals[k].why || 'non torna con il recupero RO' });
    }
    return { vals, seriali: [...seriali] };
  });
  coda = giro.catch(() => {});
  return giro;
}

async function chiudi() {
  if (_workers) await Promise.all(_workers.map(w => w.terminate()));
  _workers = null;
}

module.exports = { analizza, leggiFoto, unisci, decodifica, prepara, pgm, ROSSO, GRIGIO, chiudi };
