// node test/rm-misure.test.js
const assert = require('assert');
const { leggiRiga, vota, eSchermataMisure } = require('../lib/rm-misure.js');
const chiave = t => { const x = leggiRiga(t); return x && [x.chiave, x.v]; };

assert.deepStrictEqual(chiave('Pressione alim. pompa RO 1.7 bar   Fase RO'), ['pinP', 1.7]);
assert.deepStrictEqual(chiave('I PressioneRO15.2bar'), ['roP', 15.2]);
assert.deepStrictEqual(chiave('Tensione EDI canale #2 203 V'), ['ch2V', 203]);
assert.deepStrictEqual(chiave('Corrente EDI canale #1 51 mA'), ['ch1I', 51]);
assert.deepStrictEqual(chiave('Corrente pompa RO 2046 mA'), ['pumpI', 2.046]);
assert.deepStrictEqual(chiave('Temperatura prodotto ELIX 13.1 °C'), ['ediTemp', 13.1]);
assert.strictEqual(chiave('Recupero RO 51'), null);                 // cifra decimale persa
assert.strictEqual(chiave('Corrente EDI canale #3 20] mA'), null);  // ultima cifra letta come segno
assert.strictEqual(chiave('Portata pompa RO --- L/h'), null);
assert.strictEqual(chiave('Elettrovalvola ingresso Aperto'), null);

const riga = (t, conf = 90) => ({ t, w: t.split(' ').map(p => [p, conf]) });
const rete = ['F1AA00000A - Schermata - Misure', 'Conducibilità 252 µS/cm TC', 'Temperatura 13.7 °C'].map(t => riga(t));
let r = vota([rete, rete]);
assert.strictEqual(r.serial, 'F1AA00000A');
assert.strictEqual(r.fields.tapCond.v, 252);
assert.strictEqual(r.fields.tapTemp.v, 13.7);
assert.strictEqual(r.fields.tapTemp.low, false);

const distr = ['Resistività 15.0 MΩ.cm TC', 'Temperatura 16.2 °C'].map(t => riga(t));
assert.deepStrictEqual(Object.keys(vota([distr]).fields).sort(), ['distRes', 'distTemp']);
assert.strictEqual(vota([distr]).fields.distRes.low, true);         // un solo passaggio
// temperatura senza la riga che dice di quale pagina è: non si assegna
assert.deepStrictEqual(vota([[riga('Temperatura 16.2 °C')]]).fields, {});
// due letture discordanti con voti simili: da controllare
r = vota([[riga('Pressione RO 15.2 bar')], [riga('Pressione RO 15.2 bar')], [riga('Pressione RO 16.2 bar')]]);
assert.strictEqual(r.fields.roP.v, 15.2);
assert.strictEqual(r.fields.roP.low, true);

// sigle impossibili come matricola: si ignorano
for (const sn of ['METRE000000', 'F1AA0000M0O', '1AA00000A']) assert.strictEqual(vota([[riga(`${sn} - Schermata - Misure`)]]).serial, null);
assert(eSchermataMisure([riga('MISURE IDRAULICHE & STATO ATTUATORE')]));
assert(!eSchermataMisure([riga('F1AA00000A - Schermata - Panoramica')]));
console.log('OK');
