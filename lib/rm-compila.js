// Compila il form Routine Maintenance nella finestra Merck, solo se la pagina è del WO e della matricola attesi.
// Controllo e scrittura stanno nello stesso script: la pagina non può cambiare tra l'uno e l'altra.
function inPagina(V, A) {
  const roots = (r, out) => { out.push(r); r.querySelectorAll('*').forEach(e => { if (e.shadowRoot) roots(e.shadowRoot, out); }); return out; };
  const R = roots(document, []);
  // innerText salta ciò che è nascosto (pagine di altri WO rimaste in memoria)
  const testo = R.map(r => r.body ? r.body.innerText : Array.from(r.children).map(e => e.innerText || '').join('\n')).join('\n');
  const tutti = re => [...new Set(Array.from(testo.matchAll(re), m => m[1].toUpperCase()))];
  const wo = tutti(/Work Order Number[\s:]*(WO-\d+)/gi);
  const sn = tutti(/Serial Number[\s:]*([A-Z0-9-]{5,20})/gi);
  if (!wo.length && !sn.length) return { stato: 'senza-testata' };
  if (wo.length !== 1 || sn.length !== 1 || wo[0] !== A.wo || sn[0] !== A.matricola) return { stato: 'altro', wo, sn };

  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const righe = R.flatMap(r => Array.from(r.querySelectorAll('tr'))).filter(tr => tr.getClientRects().length);
  const compilati = [];
  for (const label in V) {
    for (const tr of righe) {
      const celle = tr.querySelectorAll('td,th');
      if (celle.length < 3 || (celle[0].textContent || '').trim().replace(/\s+/g, ' ').toLowerCase() !== label.toLowerCase()) continue;
      // prime due caselle: "prima" e "dopo" la manutenzione
      const inps = Array.from(celle).slice(1)
        .map(c => c.querySelector('input:not([type=hidden]),textarea'))
        .filter(i => i && !i.readOnly && !i.disabled).slice(0, 2);
      if (!inps.length) continue;
      for (const inp of inps) {
        if (inp.tagName === 'TEXTAREA') inp.value = V[label]; else setter.call(inp, V[label]);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        inp.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
      }
      compilati.push(label);
      break;
    }
  }
  return { stato: 'ok', compilati };
}

async function compila(webContents, valori, atteso) {
  if (!valori || typeof valori !== 'object') return { ok: false, errore: 'Nessun valore da compilare.' };
  const A = {
    wo: String((atteso && atteso.wo) || '').trim().toUpperCase(),
    matricola: String((atteso && atteso.matricola) || '').trim().toUpperCase()
  };
  if (!/^WO-\d+$/.test(A.wo) || !A.matricola) return { ok: false, errore: 'Indica Work Order e matricola.' };

  const codice = `(${inPagina})(${JSON.stringify(valori)}, ${JSON.stringify(A)})`;
  // il form può stare in un iframe, anche di un altro dominio
  const esiti = [];
  for (const frame of webContents.mainFrame.framesInSubtree) {
    const r = await frame.executeJavaScript(codice, true).catch(() => null);
    if (r) esiti.push(r);
  }
  const giusti = esiti.filter(e => e.stato === 'ok');
  if (!giusti.length) {
    const altro = esiti.find(e => e.stato === 'altro');
    return {
      ok: false,
      errore: altro
        ? `La pagina aperta è ${altro.wo.join(', ') || 'un WO non leggibile'}, matricola ${altro.sn.join(', ') || 'non leggibile'}; i dati sono per ${A.wo}, matricola ${A.matricola}. Nessun campo compilato.`
        : 'Nella finestra Merck non trovo Work Order Number e Serial Number: apri il form Routine Maintenance. Nessun campo compilato.'
    };
  }
  const compilati = new Set(giusti.flatMap(e => e.compilati));
  if (!compilati.size) return { ok: false, errore: 'Il WO è giusto ma non trovo i campi: apri le sezioni del form e riprova.' };
  const labels = Object.keys(valori);
  return { ok: true, wo: A.wo, filled: compilati.size, total: labels.length, missed: labels.filter(l => !compilati.has(l)) };
}

module.exports = { compila };
