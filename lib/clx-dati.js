// Lettura dei file del CLX (export.xml, dailymeasurements.xml).
// Senza dipendenze: lo usano il main (file scaricati dalla macchina) e la pagina (file trascinati).
(function (radice) {
  const PARAMETRI = {
    durezza: 'TAP_WATER_HARDNESS_SETPOINT',
    alcalinita: 'TAP_WATER_ALKALINITY_SETPOINT',
    co2: 'TAP_WATER_CO2_SETPOINT',
    conducibilita: 'TAP_WATER_CONDUCTIVITY_MAX_SETPOINT',
    temperatura: 'TAP_WATER_TEMPERATURE_MAX_SETPOINT'
  };
  // nomi italiani o inglesi, a seconda della lingua della macchina
  const MISURE = {
    condRete: /^Condutt\S* TC alimentazione acqua|^Tap feed TC Cond/i,
    condRo: /^Condutt\S* TC dell.alimentazione RO|^RO feed TC Cond/i,
    tempRete: /^Temperatura di alimentazione acqua|^Tap feed temp/i,
    tempRo: /^Temperatura alimentazione RO|^RO feed temp/i,
    recupero: /^Recupero RO|^RO recovery/i
  };

  const primo = (re, testo) => ((re.exec(testo) || [])[1] || '').trim();
  function testata(xml) {
    const sistema = primo(/<System_Information>([\s\S]*?)<\/System_Information>/, xml);
    return { seriale: primo(/<Serial_Number>([^<]*)</, sistema), modello: primo(/<Name>([^<]*)</, sistema) };
  }

  function leggiConfig(xml) {
    xml = String(xml || '');
    const valori = {};
    for (const [chiave, id] of Object.entries(PARAMETRI)) {
      const v = primo(new RegExp(`<Parameter\\s+Id="${id}"\\s*>\\s*<Value>([^<]*)</Value>`), xml);
      if (v !== '' && Number.isFinite(Number(v))) valori[chiave] = Number(v);
    }
    if (!Object.keys(valori).length) return { ok: false, errore: 'Nel file non ci sono le impostazioni dell\'acqua: serve export.xml o dailymeasurements.xml del CLX.' };
    return { ok: true, tipo: 'config', valori, ...testata(xml), data: primo(/<Creation_Date>([^<]*)</, xml).slice(0, 10) };
  }

  // Per ogni grandezza la media dell'ultima giornata disponibile fino a oggi (come nell'emulatore).
  function leggiMisure(xml, oggi = new Date().toLocaleDateString('sv-SE')) {
    xml = String(xml || '');
    const ultime = {};
    for (const m of xml.matchAll(/<Measurement [^>]*?Date="([\d-]+)" Name="([^"]*)"[^>]*>\s*<Values[^>]*>\s*<Minimum>[^<]*<\/Minimum>\s*<Average>([^<]*)<\/Average>/g)) {
      const [, data, nome, media] = m;
      const v = parseFloat(media);
      if (data > oggi || !(v > 0)) continue;
      const k = Object.keys(MISURE).find(x => MISURE[x].test(nome.replace(/&apos;|&#39;/g, "'")));
      if (k && !(ultime[k] && ultime[k].data >= data)) ultime[k] = { v, data };
    }
    const cond = ultime.condRete || ultime.condRo;
    if (!cond) return { ok: false, errore: 'Nel file non c\'è la conducibilità dell\'acqua in ingresso.' };
    const temp = ultime.tempRo || ultime.tempRete;
    const valori = { conducibilita: cond.v };
    if (temp) valori.temperatura = temp.v;
    if (ultime.recupero) valori.recupero = ultime.recupero.v;
    return { ok: true, tipo: 'misure', valori, fonte: ultime.condRete ? 'acqua di rete' : 'alimentazione RO', ...testata(xml), data: cond.data };
  }

  const leggiFile = xml => /<Export\b[^>]*Type="DailyMeasurements"/.test(String(xml).slice(0, 600)) ? leggiMisure(xml) : leggiConfig(xml);

  // Dal vivo: risposte di getviewparameters (stessi Id di export.xml; "[]" se non è cambiato nulla).
  const VIVO = {
    alcalinita: PARAMETRI.alcalinita, durezza: PARAMETRI.durezza, co2: PARAMETRI.co2,
    condRete: 'TAP_FEED_CONDUCTIVITY_TC_REC_VALUE', condRo: 'RO_FEED_CONDUCTIVITY_TC_REC_VALUE',
    tempRete: 'TAP_FEED_TEMPERATURE_REC_VALUE', tempRo: 'RO_TEMPERATURE_REC_VALUE',
    recupero: 'RO_RECOVERY_INSTANT_VALUE'
  };
  function leggiVivo(testo) {
    let j;
    try { j = JSON.parse(testo); } catch { return null; }
    if (!j || typeof j !== 'object') return null;
    const testoDi = x => String((x && typeof x === 'object' ? x.value : x) ?? '').trim();
    const valori = {};
    for (const [k, id] of Object.entries(VIVO)) {
      const n = Number(testoDi(j[id]).replace(',', '.'));
      if (n > 0) valori[k] = n; // a macchina ferma i sensori danno zero: non è una misura
    }
    return { ok: true, tipo: 'vivo', valori, seriale: testoDi(j.PRODUCT_SERIAL_NUMBER) };
  }
  // quello che serve all'analisi, con la stessa precedenza usata per i file
  function daVivo(v) {
    const r = { alcalinita: v.alcalinita, durezza: v.durezza, co2: v.co2, conducibilita: v.condRete ?? v.condRo, temperatura: v.tempRo ?? v.tempRete, recupero: v.recupero };
    return Object.fromEntries(Object.entries(r).filter(([, x]) => x !== undefined));
  }

  const api = { leggiFile, leggiConfig, leggiMisure, leggiVivo, daVivo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else radice.CLXDati = api;
})(this);
