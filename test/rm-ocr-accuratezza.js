// Accuratezza della lettura sulle foto annotate del CLX-Emulator:
//   node test/rm-ocr-accuratezza.js /percorso/CLX-Emulator/emulatore_src [filtro]
const fs = require('fs');
const path = require('path');
const { leggiFoto, chiudi } = require('../lib/rm-ocr.js');

(async () => {
  const [base, filtro] = process.argv.slice(2);
  const attesi = JSON.parse(fs.readFileSync(path.join(base, 'fixtures/ground_truth.json'), 'utf8'));
  let ok = 0, sicuriSbagliati = 0, segnalati = 0, mancanti = 0;
  const t0 = Date.now();
  for (const [file, gt] of Object.entries(attesi)) {
    if (filtro && !file.includes(filtro)) continue;
    const r = await leggiFoto(path.join(base, file), path.join(__dirname, '..', 'lib'));
    const errori = [];
    for (const [k, v] of Object.entries(gt)) {
      if (k === 'serial') continue;
      const f = r.fields[k];
      if (!f) { mancanti++; errori.push(`${k}: manca (${v})`); }
      else if (Math.abs(f.v - v) <= Math.max(.051, Math.abs(v) * .002)) ok++;
      else { if (f.low) segnalati++; else sicuriSbagliati++; errori.push(`${k}: ${f.v} invece di ${v}${f.low ? ' (segnalato)' : ' (SICURO)'}`); }
    }
    console.log(path.basename(file), errori.join(' | ') || 'ok');
  }
  const tot = ok + sicuriSbagliati + segnalati + mancanti;
  console.log(`\ncorretti ${ok}/${tot} (${Math.round(100 * ok / tot)}%), sbagliati senza avviso ${sicuriSbagliati}, sbagliati con avviso ${segnalati}, mancanti ${mancanti}, ${Math.round((Date.now() - t0) / 1000)} s`);
  await chiudi();
})();
