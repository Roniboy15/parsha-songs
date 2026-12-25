import {escape as esc} from "./ui.js";
import directory from "./artist-directory.js";
import {nameVariants,writing} from "./song-names.js";

// Aliases affect suggestions only. Never silently rewrite a credit.
const artists=[
  ["Avraham Fried","אברהם פריד","Avrom Fried"],
  ["Mordechai Ben David","מרדכי בן דוד","MBD","Mordechai Werdyger"],
  ["Yaakov Shwekey","יעקב שוואקי","Yaakov Shweki","Shweky"],
  ["Shlomo Carlebach","שלמה קרליבך"],
  ["Yonatan Razel","יונתן רזאל","Jonathan Razel"],
  ["Yishai Ribo","ישי ריבו","Ishay Ribo"],
  ["Motty Ilowitz","מוטי אילאוויטש","Motti Ilowitz"],
  ["Yitzchak Meir","יצחק מאיר"],["Levy Falkowitz","לוי פולקוביץ"],
  ["Michoel Streicher","מיכאל שטרייכר"],["Yingerlich","יינגערליך"],
  ["Benny Friedman","בני פרידמן"],["Mordechai Shapiro","מרדכי שפירא"],
  ["Abie Rotenberg","אייבי רוטנברג"],["Yossi Green","יוסי גרין"],
  ["Eitan Katz","איתן כץ"],["Shmueli Ungar","שמילי אונגר"],
  ["Hanan Ben Ari","חנן בן ארי","Chanan Ben Ari"]
];

export const artistKey=s=>(s||"").normalize("NFD").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
const fold=s=>artistKey(s).replaceAll("sch","sh").replaceAll("ph","f").replaceAll("w","v");
export function artistList(songs) {
  const list=new Map();
  for (const alias of artists) list.set(artistKey(alias[0]),{name:alias[0],alias,priority:1});
  const known=new Map(artists.flatMap(alias=>alias.map(value=>[artistKey(value),artistKey(alias[0])])));
  for (const [, ...names] of directory) {
    const key=names.map(v=>known.get(artistKey(v))).find(Boolean) || artistKey(names[0]);
    const entry=list.get(key);
    list.set(key,{name:entry?.name || names[0],priority:entry?.priority ?? 2,alias:[...new Set([...(entry?.alias || []),...names])]});
  }
  for (const song of songs) for (const role of ["singer","composer"]) {
    const spellings=nameVariants(song,role);
    for (const name of spellings) {
      const key=artistKey(name);
      if (!key || name.length>160) continue;
      const alias=[...new Set([...(list.get(key)?.alias || []),...spellings])];
      list.set(key,{name:name.trim(),alias,priority:0});
    }
  }
  return [...list.values()];
}

// Edit distance to the closest prefix, including swapped adjacent letters.
function distance(q,word,limit) {
  if (word.length+limit<q.length) return Infinity;
  const n=Math.min(q.length+limit,word.length);
  let prev=Array.from({length:n+1},(_,i)=>i),older;
  for(let i=1;i<=q.length;i++) {
    const row=[i];
    for(let j=1;j<=n;j++){
      row[j]=Math.min(prev[j]+1,row[j-1]+1,prev[j-1]+Number(q[i-1]!==word[j-1]));
      if (i>1 && j>1 && q[i-1]===word[j-2] && q[i-2]===word[j-1]) row[j]=Math.min(row[j],older[j-2]+1);
    }
    if (Math.min(...row)>limit) return Infinity;
    older=prev;
    prev=row;
  }
  return Math.min(...prev);
}

export function artistMatches(list,value) {
  const q=fold(value);
  if (!q) return [];
  const limit=q.length<3?0:q.length<7?1:2;
  const found=new Map();
  for(const {name,alias,priority=2} of list) {
    let best=Infinity;
    for(const raw of new Set([name,...alias])) {
      for(const part of [raw,...raw.split(/\s+/)]) {
        const s=fold(part);
        if (!s) continue;
        const score=s===q ? 0 : s.startsWith(q) ? 1 : s.includes(q) ? 2 :
          limit && best>2 ? 2+distance(q,s,limit) : Infinity;
        if (score<=limit+2) best=Math.min(best,score);
      }
    }
    if (Number.isFinite(best)) {
      const display=writing(name)===writing(value) ? name : alias.find(v=>writing(v)===writing(value)) || name;
      if (artistKey(display)!==artistKey(value)) found.set(display,Math.min(best*3+priority,found.get(display)??Infinity));
    }
  }
  return [...found.keys()].sort((a,b)=>found.get(a)-found.get(b)||a.localeCompare(b)).slice(0,5);
}

export function pairedArtists(list,value,lang) {
  const key=artistKey(value);
  const names=list.filter(({alias})=>alias.some(a=>artistKey(a)===key))
    .map(({alias})=>alias.find(a=>writing(a)===lang)).filter(Boolean);
  return [...new Set(names)].slice(0,5);
}

export function setupArtists(form,songs) {
  const list=artistList(songs);
  const {singer,composer,sameArtist,singer_alt,composer_alt}=form.elements;
  if (!sameArtist) return;
  for(const input of [singer,composer,singer_alt,composer_alt]) {
    const primary=input===singer_alt ? singer : input===composer_alt ? composer : null;
    const menu=document.createElement("div");
    menu.className="artist-menu";
    menu.id=input.name+"-options";
    menu.setAttribute("role","listbox");
    input.closest(".artist-field").append(menu);
    input.setAttribute("role","combobox");
    input.setAttribute("aria-autocomplete","list");
    input.setAttribute("aria-controls",menu.id);
    input.autocomplete="off";
    let selected=-1,choices=[];
    const close=()=>{
      selected=-1;
      menu.hidden=true;
      input.setAttribute("aria-expanded","false");
      input.removeAttribute("aria-activedescendant");
    };
    const show=()=>{
      close();
      if (input.readOnly) return;
      choices=primary && !input.value ? pairedArtists(list,primary.value,input.lang) : artistMatches(list,input.value);
      if (primary) choices=choices.filter(v=>writing(v)===input.lang);
      if (!choices.length) return;
      menu.innerHTML=choices.map((s,i)=>'<div role="option" dir="auto" id="'+menu.id+i+'" data-index="'+i+'">'+esc(s)+'</div>').join("");
      menu.hidden=false;
      input.setAttribute("aria-expanded","true");
    };
    const pick=i=>{
      input.value=choices[i];
      input.dispatchEvent(new Event("input",{bubbles:true}));
      close();
    };
    close();
    input.addEventListener("input",show);
    input.addEventListener("focus",show);
    input.addEventListener("blur",close);
    menu.onpointerdown=e=>e.preventDefault();
    menu.onclick=e=>{ if (e.target.dataset.index!=null) pick(+e.target.dataset.index); };
    input.onkeydown=e=>{
      if (e.isComposing || menu.hidden) return;
      if (e.key==="Escape") { e.preventDefault(); close(); }
      if (e.key==="Enter" && selected>=0) { e.preventDefault(); pick(selected); }
      if (["ArrowDown","ArrowUp"].includes(e.key)) {
        e.preventDefault();
        selected=e.key==="ArrowDown" ? (selected+1)%choices.length : (selected<=0?choices.length:selected)-1;
        [...menu.children].forEach((el,i)=>el.setAttribute("aria-selected",String(i===selected)));
        input.setAttribute("aria-activedescendant",menu.id+selected);
        menu.children[selected].scrollIntoView({block:"nearest"});
      }
    };
  }
}
