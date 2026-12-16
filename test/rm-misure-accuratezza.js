// node test/rm-misure-accuratezza.js <cartella foto con valori.json>
// Legge con l'app tutte le foto di schermate "Misure" e le confronta con i valori veri trascritti.
const fs = require('fs'), path = require('path');
const { leggiFoto, chiudi } = require('../lib/rm-ocr.js');

(async () => {
  const dir = process.argv[2], veri = JSON.parse(fs.readFileSync(path.join(dir, 'valori.json')));
  let ok = 0, muti = 0, avviso = 0, mancanti = 0, altraMatricola = 0;
  const t0 = Date.now();
  for (const [f, atteso] of Object.entries(veri)) {
    const r = await leggiFoto(path.join(dir, f), path.join(__dirname, '..', 'lib'));
    if (r.serial && [...atteso.serial].filter((c, i) => c === r.serial[i]).length < atteso.serial.length - 3) altraMatricola++;
    for (const [k, v] of Object.entries(atteso)) {
      if (k === 'serial') continue;
      const x = r.fields[k];
      if (!x) { mancanti++; console.log(f, k, 'manca', v); }
      else if (Math.abs(x.v - v) < 1e-6) ok++;
      else { x.low ? avviso++ : muti++; console.log(f, k, 'letto', x.v, x.low ? '(segnalato)' : 'SENZA AVVISO', 'vero', v); }
    }
  }
  await chiudi();
  console.log(`giusti ${ok}/${ok + muti + avviso + mancanti}, sbagliati senza avviso ${muti}, segnalati ${avviso}, mancanti ${mancanti}, matricole scambiate ${altraMatricola}, ${Math.round((Date.now() - t0) / Object.keys(veri).length / 100) / 10} s a foto`);
})();
