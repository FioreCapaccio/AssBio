// Porta la finestra del portale Merck sul Work Order indicato: se è già aperto resta lì,
// altrimenti cerca il suo link nell'elenco e poi nella ricerca globale del portale.

function inPagina(wo) {
  const roots = (r, out) => { out.push(r); r.querySelectorAll('*').forEach(e => { if (e.shadowRoot) roots(e.shadowRoot, out); }); return out; };
  const R = roots(document, []);
  const testo = R.map(r => r.body ? r.body.innerText : Array.from(r.children).map(e => e.innerText || '').join('\n')).join('\n');
  const aperti = [...new Set(Array.from(testo.matchAll(/Work Order Number[\s:]*(WO-\d+)/gi), m => m[1].toUpperCase()))];
  const tutti = s => R.flatMap(r => Array.from(r.querySelectorAll(s)));
  // un form di un altro WO con dei valori scritti: cambiando pagina si perderebbero
  const scritto = tutti('tr input:not([type=hidden]):not([type=checkbox]):not([type=radio]), tr textarea').some(i => i.value && !i.readOnly && !i.disabled && i.getClientRects().length);
  const link = tutti('a[href]').find(a => (a.textContent || '').trim().toUpperCase() === wo && a.getClientRects().length);
  // elenchi che caricano le righe scorrendo
  if (!link) { const righe = tutti('table tr'); if (righe.length) righe[righe.length - 1].scrollIntoView(); }
  return {
    qui: aperti.length === 1 && aperti[0] === wo,
    altroConValori: aperti.length && !aperti.includes(wo) && scritto ? aperti.join(', ') : '',
    accesso: tutti('input[type=password]').some(i => i.getClientRects().length),
    href: link ? link.href : ''
  };
}

async function guarda(webContents, wo) {
  const esiti = [];
  for (const frame of webContents.mainFrame.framesInSubtree) {
    const r = await frame.executeJavaScript(`(${inPagina})(${JSON.stringify(wo)})`, true).catch(() => null);
    if (r) esiti.push(r);
  }
  return {
    qui: esiti.some(e => e.qui),
    altroConValori: (esiti.find(e => e.altroConValori) || {}).altroConValori,
    accesso: esiti.some(e => e.accesso),
    href: (esiti.find(e => e.href) || {}).href
  };
}

// urlElenco: l'indirizzo dell'elenco WO impostato nell'app. forza: l'utente accetta di lasciare un form compilato.
async function vaiAlWo(webContents, wo, urlElenco, { forza = false, attesa = 20000, mostra = () => {} } = {}) {
  wo = String(wo || '').trim().toUpperCase();
  if (!/^WO-\d+$/.test(wo)) return { ok: false, errore: 'Work Order non valido.' };
  const elenco = new URL(urlElenco);
  let stato = await guarda(webContents, wo);
  if (stato.altroConValori && !forza && !stato.qui) return { ok: false, daConfermare: stato.altroConValori };
  mostra(); // solo ora: la finestra del portale non deve coprire la richiesta di conferma
  if (stato.qui) return { ok: true, wo };

  const pagine = [urlElenco];
  // ricerca globale dei siti Salesforce: .../s/global-search/<testo>
  const base = elenco.pathname.match(/^(.*?)\/s\//);
  if (base) pagine.push(`${elenco.origin}${base[1]}/s/global-search/${wo}`);

  const apri = async href => {
    // mai seguire un link verso un altro sito
    if (new URL(href).origin !== elenco.origin) return false;
    await webContents.loadURL(href).catch(() => {});
    return true;
  };
  if (stato.href && await apri(stato.href)) return { ok: true, wo };

  for (const pagina of pagine) {
    await webContents.loadURL(pagina).catch(() => {});
    for (const fine = Date.now() + attesa; Date.now() < fine;) {
      await new Promise(r => setTimeout(r, 1000));
      stato = await guarda(webContents, wo);
      if (stato.qui) return { ok: true, wo };
      if (stato.accesso) return { ok: false, errore: `Accedi al portale Merck, poi premi di nuovo per aprire il ${wo}.` };
      if (stato.href && await apri(stato.href)) return { ok: true, wo };
    }
  }
  return { ok: false, errore: `Non trovo il ${wo} nel portale: aprilo a mano.` };
}

module.exports = { vaiAlWo };
