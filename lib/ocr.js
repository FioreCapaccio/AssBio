// ocr.js — lettura dei display Milli-Q CLX da foto (puro: nessun DOM, nessuna libreria OCR).
// Il motore OCR è iniettato: engine.words() -> [{text,x0,y0,x1,y1,conf}] in pixel dell'immagine;
//                           engine.digits(box) -> testo del ritaglio (solo cifre/unità), opzionale.
'use strict';
const norm=s=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9#.,%/]+/g,' ').trim();
const tok=s=>norm(s).split(' ')[0].replace(/[.,:;]+$/,'');

// campo, parole dell'etichetta (in ordine), unità attesa, intervallo plausibile, parole che NON devono seguire
const LABELS=[
 ['feedP',['pressione','acqua','di','rete'],'bar',[.3,10]],
 ['pinP',['pressione','alim','pompa','ro'],'bar',[0,10]],
 ['pumpQ',['portata','pompa','ro'],'L/h',[100,900]],
 ['roP',['pressione','ro'],'bar',[1,20]],
 ['recRO',['recupero','ro'],'%',[20,90]],
 ['permK',['permeabilita','ro'],'',[1,80]],
 ['vRecirc',['valvola','ricirc'],'%',[8,100]],
 ['vDrain',['valvola','di','scarico'],'%',[8,100]],
 ['drainQ',['portata','scarico'],'L/h',[0,600],/^(dell|del)/],
 ['permQ',['portata','permeato'],'L/h',[5,500]],
 ['pumpI',['corrente','pompa','ro'],'A',[.3,5]],
 ['distPumpI',['corrente','pompa','distribuzione'],'A',[.3,8]],
 ['cfCond',['conducibilita','alimentazione','ro'],'µS',[5,5000]],
 ['cfTemp',['temperatura','alimentazione','ro'],'°C',[2,45]],
 ['rej',['reiezione','ro'],'%',[40,100]],
 ['permCond',['conducibilita','permeato'],'µS',[.2,500]],
 ['permTemp',['temperatura','permeato'],'°C',[2,45]],
 ['ediRes',['resistivita','prodotto'],'MΩ',[0,20]],
 ['ediTemp',['temperatura','prodotto'],'°C',[2,45]],
 ['ediProd',['flusso','prodotto'],'L/h',[0,400]],
 ['ediRec',['recupero','dell'],'%',[45,100]],
 ['ediDP',['delta','p','dell'],'bar',[0,6]],
 ['ediRej',['flussimetro','scarico'],'L/h',[0,300]],
 ['distP',['pressione','distribuzione'],'bar',[0,8]],
 ['tapCond',['conducibilita'],'µS',[5,5000],/^(alimentazione|permeato)/],
 ['distRes',['resistivita'],'MΩ',[0,20],/^prodotto/],
 ['lvl',['livello','serbatoio'],'',[0,1e9]],
 ['tempAlone',['temperatura'],'°C',[2,45],/^(alimentazione|permeato|prodotto)/],
];
const LABEL_BY=Object.fromEntries(LABELS.map(l=>[l[0],l]));

function lev(a,b){const m=[...Array(b.length+1).keys()];for(let i=1;i<=a.length;i++){let p=m[0];m[0]=i;for(let j=1;j<=b.length;j++){const t=m[j];m[j]=Math.min(m[j]+1,m[j-1]+1,p+(a[i-1]===b[j-1]?0:1));p=t;}}return m[b.length];}
// la parola OCR w corrisponde alla parola attesa t (tolleranza di battitura, prefisso se la parola è tagliata dal bordo)
function same(w,t,last){
  if(w===t) return true;
  if(t.length<=3) return false;
  if(lev(w,t)<=Math.floor(t.length/4)) return true;
  return last&&w.length>=Math.max(4,t.length-3)&&t.startsWith(w);
}

// "12,8 °C" -> {num,unit}; corregge le confusioni tipiche dell'OCR nelle cifre
function parseNum(t){
  if(!t) return null;
  const s=t.replace(/(\d)\s+(\d)(?=\s*(?:bar|dar|%|°|A\b|L\b|[µu]S|M[ΩQO]))/,'$1.$2').replace(/(?<=\d)[Oo]|[Oo](?=\d)/g,'0').replace(/(?<=\d)[lI|](?=[\d.,]|\s|$)/g,'1').replace(/\s+/g,' ');
  const m=s.match(/(\d{1,4})\s*[.,]\s*(\d{1,3})|(\d{1,4})/);
  if(!m) return null;
  const num=m[1]!=null?parseFloat(m[1]+'.'+m[2]):parseFloat(m[3]);
  const rest=s.slice(m.index+m[0].length);
  let unit='';
  if(/^\s*%/.test(rest)) unit='%'; else if(/^\s*(bar|dar|bor|b[a4]r)/i.test(rest)) unit='bar'; else if(/^\s*°?\s*C\b/.test(rest)) unit='°C';
  else if(/^\s*(L\s*\/?\s*[hn]|l\/h|[LU]\s*[hn]|lph)/i.test(rest)) unit='L/h'; else if(/^\s*[LI]\b/.test(rest)) unit='L'; else if(/^\s*A\b/.test(rest)) unit='A';
  else if(/^\s*[µu]S/i.test(rest)) unit='µS'; else if(/^\s*M[ΩQO]/i.test(rest)) unit='MΩ'; else if(/^\s*V\b/.test(rest)) unit='V';
  return {num,unit,raw:m[0]};
}
function unitOK(p,unit){ if(!unit||!p.unit) return true; if(unit==='L/h') return p.unit==='L/h'||p.unit==='L'; if(unit==='MΩ') return p.unit==='MΩ'; return p.unit===unit; }
const inRange=(k,v)=>{const r=LABEL_BY[k]?.[3];return !r||(v>=r[0]&&v<=r[1]);};

// parole -> righe (cluster per ordinata)
function lines(words){
  const ws=words.filter(w=>w.text.trim()).map(w=>({...w,t:tok(w.text),cy:(w.y0+w.y1)/2,h:w.y1-w.y0}));
  ws.sort((a,b)=>a.cy-b.cy);
  const L=[];
  for(const w of ws){
    const l=L.find(l=>Math.abs(l.cy-w.cy)<Math.min(l.h,w.h)*.55);
    if(l){l.w.push(w);l.cy=l.w.reduce((a,x)=>a+x.cy,0)/l.w.length;l.h=l.w.map(x=>x.h).sort((a,b)=>a-b)[l.w.length>>1];} else L.push({cy:w.cy,h:w.h,w:[w]});
  }
  for(const l of L){l.w.sort((a,b)=>a.x0-b.x0);l.x0=l.w[0].x0;l.y0=Math.min(...l.w.map(w=>w.y0));l.y1=Math.max(...l.w.map(w=>w.y1));}
  return L;
}

// cerca le etichette: sequenza di parole (al più 1 parola intrusa tra una e l'altra)
function findLabels(L){
  const found=[], used=new Set();
  const defs=[...LABELS].sort((a,b)=>b[1].length-a[1].length);
  for(const [k,toks,unit,range,notNext] of defs){
    L.forEach((l,li)=>{
      for(let i=0;i<l.w.length;i++){
        if(used.has(li+':'+i)||!same(l.w[i].t,toks[0],toks.length===1)) continue;
        const idx=[i]; let j=i, ok=true;
        for(let q=1;q<toks.length&&ok;q++){
          ok=false;
          for(let s=1;s<=2&&j+s<l.w.length;s++){
            if(used.has(li+':'+(j+s)))break;
            if(same(l.w[j+s].t,toks[q],q===toks.length-1)){idx.push(j+s);j=j+s;ok=true;break;}
          }
        }
        if(!ok) continue;
        const nx=l.w[idx[idx.length-1]+1]; if(notNext&&nx&&notNext.test(nx.t)) continue;
        const ws=idx.map(x=>l.w[x]);
        const box={x0:Math.min(...ws.map(w=>w.x0)),x1:Math.max(...ws.map(w=>w.x1)),y0:Math.min(...ws.map(w=>w.y0)),y1:Math.max(...ws.map(w=>w.y1))};
        idx.forEach(x=>used.add(li+':'+x));
        found.push({k,unit,range,li,i0:idx[0],i1:idx[idx.length-1],box,h:box.y1-box.y0,conf:Math.min(...ws.map(w=>w.conf??100))});
        break;
      }
    });
  }
  return found;
}

function candidates(L,f,found){
  const l=L[f.li], out=[];
  const nextLab=found.filter(g=>g.li===f.li&&g.box.x0>f.box.x1).map(g=>g.box.x0).sort((a,b)=>a-b)[0]??Infinity;
  // 1) stessa riga, a destra fino alla prossima etichetta
  const right=l.w.filter(w=>w.x0>=f.box.x1-2&&w.x0-f.box.x1<f.h*7&&w.x1<=nextLab+2&&!found.some(g=>g.li===f.li&&w.x0>=g.box.x0-1&&w.x1<=g.box.x1+1));
  if(right.length) out.push({text:right.map(w=>w.text).join(' '),ws:right});
  // 2) righe sotto, con sovrapposizione orizzontale
  for(let q=f.li+1;q<L.length&&L[q].y0<f.box.y1+f.h*2.6;q++){
    const t=L[q].w.filter(w=>w.x1>f.box.x0-f.h*1.5&&w.x0<f.box.x1+f.h*4&&!found.some(g=>g.li===q&&w.x0>=g.box.x0-1&&w.x1<=g.box.x1+1));
    if(t.length) out.push({text:t.map(w=>w.text).join(' '),ws:t});
  }
  // 3) stessa riga a sinistra (valore trascinato prima dell'etichetta)
  const left=l.w.filter(w=>w.x1<=f.box.x0+2&&!found.some(g=>g.li===f.li&&w.x0>=g.box.x0-1&&w.x1<=g.box.x1+1));
  if(left.length) out.push({text:left.map(w=>w.text).join(' '),ws:left});
  return out;
}

async function readScreen(engine){
  const words=await engine.words(), L=lines(words);
  const out={fields:{},serial:null,notes:[]};
  if(!L.length) return out;
  // seriale dall'intestazione
  for(const l of L.slice(0,4)){
    const t=l.w.map(w=>w.text).join(' ');
    const m=t.match(/\b([A-Z0-9]{9,11})\b\s*[-–—]\s*(Schermata|Panoramica)/i)||t.match(/\b(F[A-Z0-9]{9})\b/);
    if(m){out.serial=fixSerial(m[1]);break;}
  }
  // canali EDI
  for(const l of L){
    const t=l.w.map(w=>w.text).join(' ');
    const m=t.match(/canale\s*#?\s*([1-3])\s*(?:EDI|ED[I1l])?\s*(\d{1,3})\s*V\W{0,3}(\d{1,3})\s*mA/i);
    if(m){put(out,'ch'+m[1]+'V',+m[2],m[2]+' V',false);put(out,'ch'+m[1]+'I',+m[3],m[3]+' mA',false);}
    else{const m2=t.match(/canale\s*#?\s*([1-3])\D{0,10}?(\d{1,3})\s*V/i);if(m2)put(out,'ch'+m2[1]+'V',+m2[2],m2[2]+' V',true);}
  }
  const found=findLabels(L), has=k=>found.some(f=>f.k===k);
  addPartial(L,found,has);
  if(L.slice(0,3).some(l=>/panoramica/i.test(l.w.map(w=>w.text).join(' ')))) readOverview(L,out);
  for(const f of found){
    let k=f.k;
    if(k==='tempAlone') k=has('tapCond')?'tapTemp':'distTemp';
    if(f.pick) k=f.pick(f);
    if(out.fields[k]) continue;
    if(k==='lvl'){
      const text=[];for(let q=f.li;q<L.length&&L[q].y0<f.box.y1+f.h*3.6;q++)text.push(L[q].w.filter(w=>w.x1>f.box.x0-f.h&&w.x0<f.box.x1+f.h*3).map(w=>w.text).join(' '));
      const s=text.join(' ');const mL=s.match(/(\d{1,3})\s*L\b/),mP=s.match(/(\d{1,3})\s*%/);
      if(mL&&+mL[1]<=200)put(out,'tankL',+mL[1],mL[0],false); if(mP&&+mP[1]<=100)put(out,'tankPct',+mP[1],mP[0],false);
      continue;
    }
    const unit=f.unit, range=f.range;
    let val=null;
    for(const c of candidates(L,f,found)){const p=parseNum(c.text);if(p&&unitOK(p,unit)&&p.num>=range[0]&&p.num<=range[1]){val=p;c.ws.forEach(w=>w.used=true);break;}}
    if(!val&&engine.digits){
      const box={x0:f.box.x0-f.h*.5,x1:f.box.x0+Math.max(f.box.x1-f.box.x0,f.h*9),y0:f.box.y1,y1:f.box.y1+f.h*1.9};
      for(const tx of [].concat(await engine.digits(box))){const p=parseNum(tx); if(p&&unitOK(p,unit)&&p.num>=range[0]&&p.num<=range[1]){val=p;out.notes.push(k+': da ritaglio cifre');break;}}
    }
    if(val&&f.pick){k=f.pick(f,val); if(!k)continue; if(out.fields[k])continue;}
    if(val){put(out,k,val.num,val.raw+(val.unit?' '+val.unit:''),f.conf<60||!!f.partial||(!!unit&&!val.unit));if(out.fields[k])out.fields[k].box=f.box,out.fields[k].unit=unit,out.fields[k].range=range;}
  }
  orphans(L,out,k=>found.some(f=>f.k===k)||!!out.fields[k]);
  return out;
}
// etichette tagliate dal bordo dello schermo ("Corrente pom", "Pressio", "entazione RO 303 µS"): il campo si decide dal contesto o dal valore
function addPartial(L,found,has){
  const prod=()=>has('pinP')||has('vRecirc')||has('vDrain')||has('permK')||has('recRO');
  const rules=[ // [regex sulla parola, parola precedente richiesta, unità, intervallo, scelta campo]
    [/^po\w*$/,/^corrente/,'A',[.3,8],(f,v)=>v?(v.num<2.4?'pumpI':'distPumpI'):'pumpI'],
    [/^pom\w*$/,/^portata/,'L/h',[100,900],()=>'pumpQ'],
    [/^pressio\w*$/,null,'bar',[.3,20],()=>prod()?'roP':'distP'],
    [/^recup\w*$/,null,'%',[20,100],()=>prod()?'recRO':'ediRec'],
    [/^perme\w*$/,null,'',[1,80],()=>'permK'],
    [/^reiezio\w*$/,null,'%',[40,100],()=>'rej'],
    [/^conduc\w*$/,null,'µS',[.2,5000],()=>has('rej')?'permCond':'cfCond'],
  ];
  const inFound=(li,w)=>found.some(g=>g.li===li&&w.x0>=g.box.x0-1&&w.x1<=g.box.x1+1);
  L.forEach((l,li)=>{
    l.w.forEach((w,i)=>{
      if(inFound(li,w)) return;
      for(const [re,prev,unit,range,pick] of rules){
        if(!re.test(w.t)) continue;
        if(prev&&!(i>0&&prev.test(l.w[i-1].t))) continue;
        const ws=prev?[l.w[i-1],w]:[w];
        const box={x0:Math.min(...ws.map(x=>x.x0)),x1:Math.max(...ws.map(x=>x.x1)),y0:Math.min(...ws.map(x=>x.y0)),y1:Math.max(...ws.map(x=>x.y1))};
        found.push({k:'partial',unit,range,li,box,h:box.y1-box.y0,conf:60,partial:true,pick});
        break;
      }
    });
    // inizio riga tagliato a sinistra: "...entazione RO 303 µS/cm" = alimentazione RO
    const a=l.w[0], b=l.w[1];
    if(a&&b&&/^\w{4,}azione$/.test(a.t)&&a.t!=='alimentazione'&&b.t==='ro'&&!inFound(li,a)){
      const box={x0:a.x0,x1:b.x1,y0:Math.min(a.y0,b.y0),y1:Math.max(a.y1,b.y1)};
      found.push({k:'partial',unit:'',range:[2,5000],li,box,h:box.y1-box.y0,conf:60,partial:true,pick:(f,v)=>v&&v.unit==='°C'?'cfTemp':v&&v.unit==='µS'?'cfCond':null});
    }
    // riga con la parte iniziale illeggibile che finisce in 'RO <valore> °C' = temperatura alimentazione RO
    if(a&&b&&!inFound(li,a)&&l.w.some((w,i)=>w.t==='ro'&&i>=1)&&/°\s*C/i.test(l.w.map(w=>w.text).join(' '))&&!found.some(g=>g.li===li)){
      const i=l.w.findIndex(w=>w.t==='ro'), ws=l.w.slice(Math.max(0,i-1),i+1);
      const box={x0:Math.min(...ws.map(x=>x.x0)),x1:Math.max(...ws.map(x=>x.x1)),y0:Math.min(...ws.map(x=>x.y0)),y1:Math.max(...ws.map(x=>x.y1))};
      found.push({k:'partial',unit:'°C',range:[2,45],li,box,h:box.y1-box.y0,conf:60,partial:true,pick:()=>'cfTemp'});
    }
  });
}
// valori senza etichetta (etichetta tagliata o illeggibile): si deducono da unità e dal contesto della schermata
function orphans(L,out,has){
  const prod=has('pinP')||has('vRecirc')||has('vDrain')||has('permK')||has('recRO')||has('roP'), edi=has('ediProd')||has('ediDP')||has('ediRej');
  for(const l of L) l.w.forEach((w,i)=>{
    if(w.used||!/\d/.test(w.t)) return;
    const txt=l.w.slice(i,i+3).map(x=>x.text).join(' '), p=parseNum(txt); if(!p) return;
    const put_=(k)=>{ if(!out.fields[k]){put(out,k,p.num,p.raw+(p.unit?' '+p.unit:''),true);out.fields[k].orphan=true;w.used=true;} };
    if(/\d\s*L\s*[\/hn]*\s*\/?\s*bar/i.test(txt)&&p.num>=1&&p.num<=80) put_('permK');
    else if(prod&&p.unit==='%'&&p.num>=20&&p.num<=90) put_('recRO');
    else if(edi&&p.unit==='%'&&p.num>=20&&p.num<=100) put_('ediRec');
    else if(prod&&p.unit==='bar'&&p.num>=3&&p.num<=17) put_('roP');
  });
}
// schermata Panoramica: tre pannelli (produzione | stoccaggio | distribuzione) con numeri grandi
function readOverview(L,out){
  const W=Math.max(...L.flatMap(l=>l.w.map(w=>w.x1))), third=x=>x<W*.36?0:x<W*.66?1:2;
  const all=L.flatMap(l=>l.w.map(w=>({...w,li:l})));
  for(const l of L){
    for(let i=0;i<l.w.length;i++){
      const w=l.w[i], nx=l.w[i+1], p=parseNum(w.text+(nx?' '+nx.text:''));
      if(!p||!/^[\d.,]+$/.test(w.text.replace(/\s/g,''))) continue;
      const th=third((w.x0+w.x1)/2);
      if(th===1&&p.unit==='L'&&!out.fields.tankL) put(out,'tankL',p.num,p.raw+' L',false);
      if(th===1&&p.unit==='%'&&!out.fields.tankPct) put(out,'tankPct',p.num,p.raw+' %',false);
      if(th===2&&/M/i.test(nx?nx.text:'')&&!out.fields.distRes) put(out,'distRes',p.num,p.raw+' MΩ',false);
      if(th===0&&/M/i.test(nx?nx.text:'')&&!out.fields.prodRes) put(out,'prodRes',p.num,p.raw+' MΩ',false);
      if(p.unit==='°C'&&th===2&&!out.fields.distTemp) put(out,'distTemp',p.num,p.raw+' °C',false);
      if(p.unit==='°C'&&th===0&&!out.fields.prodTemp) put(out,'prodTemp',p.num,p.raw+' °C',false);
    }
  }
}
// controlli di plausibilità: segnalano (non scartano) letture sospette
const TANK_L=87, DEC=new Set(['pumpI','distPumpI','cfTemp','permTemp','ediTemp','tapTemp','distTemp','ediDP','ediRes','roP','pinP','feedP','distP','rej','permCond','recRO','ediRec','permK']);
function sanity(out){
  const F=out.fields;
  for(const [k,f] of Object.entries(F)) if(DEC.has(k)&&!/[.,]/.test(f.raw||'')){f.low=true;f.why='manca la parte decimale';}
  if(F.tankL&&F.tankPct){const exp=F.tankPct.v*TANK_L/100; const vol=F.tankL.v/F.tankPct.v*100; if(vol>60&&vol<200){/* volume serbatoio plausibile (87 L sui 7xxx, circa 137 L sull'8120): nessuna correzione */} else if(Math.abs(F.tankL.v-exp)>10){const d=Math.round(F.tankL.v/TANK_L*100); if(d<=100){F.tankPct.alt=[F.tankPct.v];F.tankPct.v=d;F.tankPct.raw=d+' %';} F.tankPct.low=F.tankL.low=true;F.tankPct.why=`dedotto dal volume (${F.tankL.v} L)`;F.tankL.why='da confermare con la percentuale';}}
  else if(F.tankL&&F.tankL.v<10){F.tankL.low=true;F.tankL.why='valore troppo basso';}
  if(F.pinP&&F.feedP&&F.pinP.v>F.feedP.v+.05){F.pinP.low=F.feedP.low=true;F.pinP.why=F.feedP.why='pressione ingresso pompa maggiore della rete';}
  return out;
}
// coerenza tra valori della stessa macchina: segnala e ESCLUDE (excl) i valori incompatibili con gli altri
function crossCheck(vals){
  const v=k=>vals[k]&&vals[k].v, bad=(k,why)=>{if(vals[k]){vals[k].low=true;vals[k].excl=true;vals[k].why=why;}};
  for(const f of Object.values(vals)) if(f.excl&&f.why&&/^incoerente/.test(f.why)){f.excl=false;}   // ricalcola da zero
  // temperature: nessuna deve discostarsi di oltre 6 °C dalla mediana (cifra iniziale persa: 20,6 -> 6)
  const T=['cfTemp','permTemp','tapTemp','ediTemp','distTemp'].filter(k=>vals[k]&&!vals[k].manual);
  const ts=T.map(k=>v(k)-(k==='ediTemp'?1.5:k==='distTemp'?4:0)).sort((a,b)=>a-b);
  if(ts.length>=3){const med=ts[ts.length>>1]; for(const k of T){const adj=v(k)-(k==='ediTemp'?1.5:k==='distTemp'?4:0); if(Math.abs(adj-med)>6) bad(k,'incoerente con le altre temperature ('+med.toFixed(0)+' °C circa)');}}
  // recupero RO = permeato / (permeato + scarico)
  if(v('recRO')!=null&&v('permQ')!=null&&v('drainQ')!=null&&!vals.recRO.manual){const c=v('permQ')/(v('permQ')+v('drainQ'))*100; if(Math.abs(c-v('recRO'))>4) bad('recRO','incoerente con le portate (atteso '+c.toFixed(0)+' %)');}
  // recupero EDI = prodotto / (prodotto + scarico)
  if(v('ediRec')!=null&&v('ediProd')!=null&&v('ediRej')!=null&&!vals.ediRec.manual&&!vals.ediRej.excl){const c=v('ediProd')/(v('ediProd')+v('ediRej'))*100; if(Math.abs(c-v('ediRec'))>5) bad('ediRec','incoerente con i flussi (atteso '+c.toFixed(0)+' %)');}
  // reiezione = 1 - cond. permeato / cond. alimentazione RO
  if(v('cfCond')!=null&&v('permCond')!=null&&v('rej')!=null&&v('rej')<99.9&&!vals.cfCond.manual){const c=v('permCond')/(1-v('rej')/100); if(c>0&&Math.abs(v('cfCond')-c)/c>.45) bad('cfCond','incoerente con reiezione e conducibilità permeato (atteso circa '+c.toFixed(0)+' µS/cm)');}
  // il prodotto EDI non può superare il permeato (cifre iniziali perse: 117 -> 7)
  if(v('permQ')!=null&&v('ediProd')!=null&&!vals.permQ.manual&&v('permQ')<v('ediProd')*.85) bad('permQ','incoerente con il prodotto EDI ('+v('ediProd')+' lph)');
  // più di una cifra decimale dove il display ne mostra una
  for(const k of ['recRO','rej','roP','pinP','feedP','permK','permCond','permTemp','cfTemp','tapTemp','ediTemp','distTemp','pumpI','distPumpI']) if(vals[k]&&!vals[k].manual&&Math.round(v(k)*10)/10!==v(k)&&!(k==='pumpI'||k==='distPumpI')) bad(k,'troppe cifre decimali');
  return vals;
}
// più letture della stessa foto (scale diverse): vince il valore su cui concordano di più; se solo una lo trova -> bassa confidenza
async function readPhoto(engines,opt){
  // opt.parallel: ogni motore ha un proprio worker; altrimenti i passaggi sono sequenziali (worker condiviso)
  const rs=opt&&opt.parallel?await Promise.all(engines.map(e=>readScreen(e))):[]; if(!(opt&&opt.parallel)) for(const e of engines) rs.push(await readScreen(e));
  const out={fields:{},serial:null,notes:[],passes:rs.length};
  const sv=rs.map(r=>r.serial).filter(Boolean); out.serial=sv.sort((a,b)=>sv.filter(x=>x===b).length-sv.filter(x=>x===a).length)[0]||null;
  const keys=new Set(rs.flatMap(r=>Object.keys(r.fields)));
  for(const k of keys){
    const vs=rs.map(r=>r.fields[k]).filter(Boolean), cnt=new Map();
    for(const f of vs) cnt.set(f.v,(cnt.get(f.v)||0)+(f.low?1:1.6));
    const best=[...cnt.entries()].sort((a,b)=>b[1]-a[1]||(vs.findIndex(f=>f.v===a[0])-vs.findIndex(f=>f.v===b[0])))[0];
    const f=vs.find(f=>f.v===best[0]);
    out.fields[k]={v:f.v,raw:f.raw,low:best[1]<2.2&&rs.length>1,votes:best[1],alt:[...cnt.keys()].filter(v=>v!==f.v)};
    // valore incerto (un solo voto o letture discordanti): rilettura del ritaglio a 4x, solo cifre
    if((best[1]<2.2||out.fields[k].alt.length)&&f.box){
      const idx=rs.findIndex(r=>r.fields[k]&&r.fields[k].v===f.v), e=engines[idx];
      if(e&&e.digits){
        const h=f.box.y1-f.box.y0, box={x0:f.box.x0-h*.5,x1:f.box.x0+Math.max(f.box.x1-f.box.x0,h*9),y0:f.box.y1-h*.1,y1:f.box.y1+h*1.9};
        let p=null; for(const tx of [].concat(await e.digits(box))){const q=parseNum(tx); if(q&&unitOK(q,f.unit)&&q.num>=f.range[0]&&q.num<=f.range[1]){p=q;break;}}
        if(p){
          if(p.num!==f.v){out.notes.push(k+': '+f.v+' -> '+p.num+' (ritaglio)');out.fields[k].alt.push(f.v);out.fields[k].v=p.num;out.fields[k].raw=p.raw+(p.unit?' '+p.unit:'');}
          out.fields[k].low=false; out.fields[k].verified=true;
        }
      }
    }
    delete out.fields[k].box;
  }
  return sanity(out);
}
function put(out,k,v,raw,low){ if(out.fields[k]&&!low) return; out.fields[k]={v,raw,low:!!low}; }
function fixSerial(s){ // F9BA88095B: F,cifra,lettera,lettera,5 cifre,lettera
  const a=s.toUpperCase().split(''); const D=c=>/[0-9]/.test(c), fixD={O:'0',Q:'0',D:'0',I:'1',T:'1',L:'1',S:'5',B:'8',Z:'2',G:'6'}, fixL={'0':'O','1':'I','5':'S','8':'B','2':'Z','6':'G'};
  if(a.length!==10) return s.toUpperCase();
  for(let i=0;i<10;i++){const wantD=i===1||(i>=4&&i<=8); if(wantD&&!D(a[i])&&fixD[a[i]])a[i]=fixD[a[i]]; if(!wantD&&D(a[i])&&fixL[a[i]]&&i!==0)a[i]=fixL[a[i]];}
  return a.join('');
}
const sameSerial=(a,b)=>!!a&&!!b&&a.length===b.length&&[...a].filter((c,i)=>c===b[i]).length>=a.length-3;

if(typeof module!=='undefined') module.exports={readScreen,readPhoto,sanity,crossCheck,parseNum,lines,findLabels,LABELS,norm,sameSerial,fixSerial};
if(typeof window!=='undefined') window.ocrCLX={readScreen,readPhoto,sanity,crossCheck,parseNum,lines,findLabels,LABELS,norm,sameSerial,fixSerial};
