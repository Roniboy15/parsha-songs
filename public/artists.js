import {escape as esc} from "./ui.js";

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
  for (const alias of artists) list.set(artistKey(alias[0]),{name:alias[0],alias});
  for (const song of songs) for (const name of [song.singer,song.composer]) {
    const key=artistKey(name);
    if (key && name.length<=160) list.set(key,{name:name.trim(),alias:list.get(key)?.alias || [name]});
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
  for(const {name,alias} of list) {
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
      const display=/[א-ת]/.test(value) && alias[1] && /[א-ת]/.test(alias[1]) ? alias[1] : name;
      if (artistKey(display)!==artistKey(value)) found.set(display,Math.min(best,found.get(display)??Infinity));
    }
  }
  return [...found.keys()].sort((a,b)=>found.get(a)-found.get(b)||a.localeCompare(b)).slice(0,5);
}

export function setupArtists(form,songs) {
  const list=artistList(songs);
  const {singer,composer,sameArtist}=form.elements;
  if (!sameArtist) return;
  const sync=()=>{
    composer.readOnly=sameArtist.checked;
    if (sameArtist.checked) composer.value=singer.value;
  };
  let previous=composer.value;
  sameArtist.checked=!!singer.value && singer.value===composer.value;
  sameArtist.onchange=()=>{
    if (sameArtist.checked) previous=composer.value;
    else composer.value=previous;
    sync();
    if (sameArtist.checked && !singer.value) singer.focus();
  };
  singer.addEventListener("input",sync);
  sync();
  for(const input of [singer,composer]) {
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
      choices=artistMatches(list,input.value);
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
