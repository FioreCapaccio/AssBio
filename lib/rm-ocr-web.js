// Lettura delle foto del display CLX nel browser (iPad): stessa logica di rm-ocr.js, ma con canvas
// al posto di Jimp e tesseract.js nel WebView al posto del processo principale di Electron.
// Se si cambia una regola di lettura in rm-ocr.js, va cambiata anche qui.
// Richiede: window.ocrCLX (ocr.js), window.rmMisure (rm-misure.js), window.Tesseract e i file in vendor/tesseract/.
(function () {
  'use strict';
  const SCALE = [0.6, 1, 1.5];
  const GRIGIO = [.299, .587, .114], ROSSO = [1, 0, 0];
  const BASE = new URL('vendor/tesseract/', location.href).href;

  const pgm = (g, w, h) => {
    const testa = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`), out = new Uint8Array(testa.length + g.length);
    out.set(testa); out.set(g, testa.length);
    return out;
  };
  const tela = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // File -> immagine con l'orientamento giusto (le foto dell'iPad sono "ruotate" nei metadati)
  async function decodifica(file) {
    return createImageBitmap(file, { imageOrientation: 'from-image' });
  }

  // foto (o un suo ritaglio) -> grigi larghi `larghezza` px con contrasto stirato
  function prepara(src, peso = GRIGIO, larghezza = 2200, ritaglio) {
    const r = ritaglio || { x: 0, y: 0, w: src.width, h: src.height };
    const W = larghezza, H = Math.max(1, Math.round(r.h * W / r.w));
    const c = tela(W, H), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;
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

  function scala({ W, H, g }, sc) {
    if (sc === 1) return pgm(g, W, H);
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let j = 0; j < g.length; j++) { rgba[j * 4] = rgba[j * 4 + 1] = rgba[j * 4 + 2] = g[j]; rgba[j * 4 + 3] = 255; }
    const a = tela(W, H); a.getContext('2d').putImageData(new ImageData(rgba, W, H), 0, 0);
    const w2 = Math.round(W * sc), h2 = Math.round(H * sc), b = tela(w2, h2), cb = b.getContext('2d', { willReadFrequently: true });
    cb.imageSmoothingQuality = 'high';
    cb.drawImage(a, 0, 0, w2, h2);
    const d = cb.getImageData(0, 0, w2, h2).data, out = new Uint8Array(w2 * h2);
    for (let j = 0; j < out.length; j++) out[j] = d[j * 4];
    return pgm(out, w2, h2);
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
          const big = new Uint8Array(cw * ch).fill(255);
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

  async function creaWorker() {
    return window.Tesseract.createWorker('ita', 1, {
      workerPath: BASE + 'worker.min.js',
      corePath: BASE + 'tesseract-core-simd-lstm.wasm.js',
      langPath: BASE, gzip: false, cacheMethod: 'none',
      workerBlobURL: false // il worker si carica dal file dell'app, non da un blob
    });
  }

  function unisci(vals, campi) {
    for (const [k, f] of Object.entries(campi)) {
      const cur = vals[k];
      if (!cur || (cur.low && !f.low)) vals[k] = { v: f.v, low: f.low, why: f.why };
      else if (cur.v !== f.v && (!f.low || cur.low)) { cur.low = true; cur.why = `letture diverse tra foto (${cur.v} / ${f.v})`; }
    }
    return vals;
  }

  async function righe(worker, img, psm) {
    await worker.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: '', preserve_interword_spaces: '1' });
    const { data } = await worker.recognize(pgm(img.g, img.W, img.H));
    return data.lines.map(l => ({ t: l.text.trim(), w: l.words.map(x => [x.text, x.confidence, x.bbox.x0, x.bbox.y0]) }));
  }

  // Il riquadro dell'elenco, ritagliato dalla foto originale a partire dal titolo.
  function riquadro(src, primo) {
    const titolo = primo.flatMap(r => r.w).find(w => /misur|sensor/i.test(w[0]) && w[0] === w[0].toUpperCase());
    if (!titolo) return null;
    const k = src.width / 2200;
    const x = Math.max(0, Math.round((titolo[2] - 50) * k)), y = Math.max(0, Math.round((titolo[3] - 90) * k));
    return prepara(src, ROSSO, 1800, { x, y, w: Math.min(src.width - x, Math.round(920 * k)), h: Math.min(src.height - y, Math.round(620 * k)) });
  }

  async function leggiFoto(file, w) {
    const { ocrCLX: ocr, rmMisure: misure } = window;
    const src = await decodifica(file);
    try {
      const img = prepara(src), primo = await righe(w[0], img, '6');
      if (misure.eSchermataMisure(primo)) {
        const rossa = prepara(src, ROSSO), taglio = riquadro(src, primo);
        return misure.vota([primo, ...await Promise.all([
          righe(w[0], rossa, '4'), righe(w[1], img, '11'), ...(taglio ? [righe(w[2], taglio, '6')] : [])
        ])]);
      }
      return ocr.readPhoto(SCALE.map((sc, i) => motore(w[i], img, sc)), { parallel: true });
    } finally { if (src.close) src.close(); }
  }

  // Stessa forma della risposta del programma Mac: { ok, seriali, campi } oppure { ok:false, errore }
  async function analizza(files, progresso) {
    let w = [];
    try {
      w = await Promise.all(SCALE.map(() => creaWorker()));
      const vals = {}, seriali = new Set();
      for (let i = 0; i < files.length; i++) {
        progresso(i + 1, files.length);
        const r = await leggiFoto(files[i], w);
        if (r.serial) seriali.add(r.serial);
        unisci(vals, r.fields);
      }
      window.ocrCLX.crossCheck(vals);
      if (vals.recRO && vals.recRO.excl && /portate/.test(vals.recRO.why)) {
        for (const k of ['permQ', 'drainQ']) Object.assign(vals[k], { low: true, why: vals[k].why || 'non torna con il recupero RO' });
      }
      const campi = Object.fromEntries(Object.entries(vals).map(([k, f]) => [k, { v: f.v, dubbio: !!f.low, escluso: !!f.excl, perche: f.why || '' }]));
      return { ok: true, seriali: [...seriali], campi };
    } catch (e) {
      return { ok: false, errore: e.message || String(e) };
    } finally {
      await Promise.all(w.map(x => x.terminate().catch(() => {}))); // libera la memoria: sull'iPad è poca
    }
  }

  window.rmOcrWeb = { analizza };
})();
