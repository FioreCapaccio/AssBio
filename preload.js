// Preload (sandbox attivo): espone al renderer SOLO i metodi per l'archivio su cartella,
// via contextBridge. I nomi dei file sono sempre validati da una whitelist nel processo
// main (main.js). L'unica eccezione che riceve un percorso testuale dal renderer è
// impostaCartellaBackup() (l'utente digita/incolla la cartella dei backup automatici in
// Impostazioni): il testo viene trattato come non fidato e validato lato main (deve essere
// un percorso assoluto, scrivibile) prima di essere usato — vedi
// archivio:impostaCartellaBackup in main.js. Espone solo ipcRenderer.invoke verso canali
// "archivio:*" — niente accesso generico a ipcRenderer o a Node.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ivdFS', {
  info: () => ipcRenderer.invoke('archivio:info'),
  leggiTutto: () => ipcRenderer.invoke('archivio:leggiTutto'),
  scrivi: (payload) => ipcRenderer.invoke('archivio:scrivi', payload),
  backupSnapshot: (contenuto) => ipcRenderer.invoke('archivio:backupSnapshot', contenuto),
  apriCartella: () => ipcRenderer.invoke('archivio:apriCartella'),
  scegliCartella: () => ipcRenderer.invoke('archivio:scegliCartella'),
  spostaArchivio: () => ipcRenderer.invoke('archivio:sposta'),
  impostaCartellaBackup: (percorso) => ipcRenderer.invoke('archivio:impostaCartellaBackup', percorso),
  // Riporta il focus di tastiera alla pagina dopo un confirm()/alert() nativo (vedi main.js).
  ripristinaFocus: () => ipcRenderer.invoke('finestra:ripristinaFocus'),
});

// Accessi (Supabase + portale Merck) nel backup: le password vivono solo nel main, cifrate dal
// sistema operativo; nel file di backup finiscono cifrate con la "password del backup".
// segretiPerBackup() restituisce solo testo già cifrato; leggiSupabase() è l'unico canale che
// riporta una password al renderer (serve a precompilare il login Supabase, fatto lato renderer).
contextBridge.exposeInMainWorld('ivdAccessi', {
  statoPasswordBackup: () => ipcRenderer.invoke('backup:statoPassword'),
  impostaPasswordBackup: (password) => ipcRenderer.invoke('backup:impostaPassword', password),
  segretiPerBackup: () => ipcRenderer.invoke('backup:segreti'),
  ripristinaSegreti: (cifrati, password) => ipcRenderer.invoke('backup:ripristinaSegreti', cifrati, password),
  salvaSupabase: (email, password) => ipcRenderer.invoke('credenziali:salvaSupabase', email, password),
  leggiSupabase: () => ipcRenderer.invoke('credenziali:supabase'),
});

// Pagina "Acqua CLX": apre la macchina in rete locale e riceve i file scaricati.
contextBridge.exposeInMainWorld('clxAcqua', {
  apri: (ip) => ipcRenderer.invoke('acqua:apri', ip),
  onConfig: (cb) => ipcRenderer.on('acqua:config', (event, esito) => cb(esito)),
});

// Ponte per il portale Merck (chiamate/WO → appuntamenti). Solo invoke verso canali
// "merck:*" stretti: le credenziali salvate NON tornano mai al renderer (la password
// resta nel main, cifrata con safeStorage); il renderer passa solo l'URL del portale.
contextBridge.exposeInMainWorld('merckPortal', {
  login: (url) => ipcRenderer.invoke('merck:login', url),
  scarica: (url) => ipcRenderer.invoke('merck:scarica', url),
  scaricaRender: (url) => ipcRenderer.invoke('merck:scaricaRender', url),
  logout: () => ipcRenderer.invoke('merck:logout'),
  // Accesso in background: login() si risolve a esito noto ({connesso, manuale, dettaglio});
  // mostraFinestra() porta in primo piano la finestra del portale (o ne apre una visibile).
  mostraFinestra: (url) => ipcRenderer.invoke('merck:mostraFinestra', url),
  vaiAlWo: (wo, url, forza) => ipcRenderer.invoke('merck:vaiAlWo', wo, url, forza),
  statoCorrente: () => ipcRenderer.invoke('merck:statoCorrente'),
  onStato: (callback) => ipcRenderer.on('merck:stato', (event, stato) => callback(stato)),
  salvaCredenziali: (user, password) => ipcRenderer.invoke('merck:salvaCredenziali', user, password),
  credenzialiInfo: () => ipcRenderer.invoke('merck:credenzialiInfo'),
  salvaHtml: (html) => ipcRenderer.invoke('merck:salvaHtml', html),
  salvaHtmlLogin: () => ipcRenderer.invoke('merck:salvaHtmlLogin'),
  compilaForm: (valori, atteso) => ipcRenderer.invoke('merck:compilaForm', valori, atteso),
  selezionaFoto: () => ipcRenderer.invoke('merck:selezionaFoto'),
  analizzaFoto: (percorsi) => ipcRenderer.invoke('merck:analizzaFoto', percorsi),
  permessoFotocamera: () => ipcRenderer.invoke('merck:permessoFotocamera'),
  salvaFotoScattata: (bytes) => ipcRenderer.invoke('merck:salvaFotoScattata', bytes),
  onOcrProgresso: (cb) => ipcRenderer.on('merck:ocrProgresso', (ev, prog) => cb(prog)),
  // Diagnostica live del tentativo di autofill in corso (vedi merckInviaDiagnostica in
  // main.js): solo testo descrittivo dell'esito, mai credenziali. Permette di vedere cosa
  // succede durante il login anche nel pacchetto di produzione, senza DevTools.
  onDiagnostica: (callback) => ipcRenderer.on('merck:diagnostica', (event, messaggio) => callback(messaggio)),
});
