import {api,escape as esc,icon} from "./ui.js";
import {wordParts,marked,mergeRanges} from "./words.js";
import {languages} from "./i18n.js";

export function verseLines(result,code,t,ranges=result.marks[code].ranges,editable=false) {
  return wordParts(result.verses,code).map(({number,parts})=>{
    const text=parts.map(({text,index})=>{
      if (index==null) return esc(text);
      if (editable) return `<button type="button" data-word="${index}" aria-pressed="false">${esc(text)}</button>`;
      return marked(ranges,index) ? "<mark>"+esc(text)+"</mark>" : esc(text);
    }).join("");
    return `<span><sup dir="ltr">${esc(number)}</sup>${text||t("untranslated")}</span>`;
  }).join(" ");
}

const direction=lang=>`lang="${lang}" dir="${lang==="he"?"rtl":"ltr"}"`;
const note=err=>err.status===429?"wait":err.message==="duplicate"?"marksDuplicate":
  err.status===409 || err.status===404?"marksStale":"error";

export function editMarks({el,title,citation,lang,admin,t,dialog,modal,done}) {
  const result=structuredClone(el.passage);
  const codes=lang==="he" || !result.verses.some(v=>v.translation) ? ["he"] : ["he",lang];
  modal(t("markWords"),`<section id="wordEditor">
    <p class="mark-title"><bdi>${esc(title)}</bdi> · ${citation}</p>
    <p class="mark-help">${t("markHelp")}</p>
    ${codes.length>1?`<div class="mark-langs">${codes.map(code=>
      `<button type="button" data-code="${code}">${languages[code]}</button>`).join("")}</div>`:""}
    ${codes.length>1?`<small class="mark-lang-hint">${t("markSeparately")}</small>`:""}
    <div class="word-box"></div>
    <div class="selection-tools">
      <button class="link" id="take" disabled>${icon("plus",17)}${t("addSelection")}</button>
      <button class="link" id="clearChoice" hidden>${t("cancelSelection")}</button>
    </div>
    <div id="ranges" aria-live="polite"></div>
    <p class="mark-help">${t(admin?"markAdmin":"markReview")}</p>
    <div class="message" role="alert"></div>
    <button class="primary" id="sendMarks" disabled>${t(admin?"publishMarks":"sendMarks")}</button>
  </section>`);
  const root=dialog.querySelector("#wordEditor");
  const find=s=>root.querySelector(s);
  const box=find(".word-box"), take=find("#take"),send=find("#sendMarks"),clear=find("#clearChoice");
  const ranges=Object.fromEntries(codes.map(c=>[c,[...result.marks[c].ranges]]));
  let code,choice=[],buttons;
  function draw(){
    const active=ranges[code];
    for(const [i,btn] of buttons.entries()) {
      const selected=choice.length && i>=Math.min(...choice) && i<=Math.max(...choice);
      const added=marked(active,i);
      btn.classList.toggle("choosing",!!selected);
      btn.classList.toggle("added",added);
      btn.setAttribute("aria-pressed",String(!!selected || added));
    }
    take.disabled=!choice.length || active.length>=64;
    clear.hidden=!choice.length;
    find("#ranges").innerHTML=active.map(([a,b],i)=>{
      const excerpt=buttons.slice(a,b+1).map(b=>b.textContent).join(" ");
      return `<button type="button" data-remove="${i}" aria-label="${esc(t("remove")+" "+excerpt)}">
        <bdi>${esc(excerpt)}</bdi>${icon("close",14)}</button>`;
    }).join("");
    send.disabled=!!choice.length || !codes.some(changed);
    find(".message").textContent="";
  }
  const changed=c=>JSON.stringify(ranges[c])!==JSON.stringify(result.marks[c].ranges);
  function show(c) {
    code=c;
    choice=[];
    for(const tab of root.querySelectorAll("[data-code]")) {
      tab.setAttribute("aria-pressed",String(c===tab.dataset.code));
      tab.disabled=false;
    }
    box.innerHTML=`<div ${direction(c)}>${verseLines(result,c,t,[],true)}</div>`;
    buttons=[...box.querySelectorAll("[data-word]")];
    box.scrollTop=0;
    draw();
  }
  root.onclick=e=>{
    const button=e.target.closest("button");
    if (!button || button===send || send.getAttribute("aria-busy")) return;
    const {word,remove,code:next}=button.dataset;
    if (next) {if(next!==code) show(next);return;}
    if (word!=null) choice=choice.length===1?[choice[0],Number(word)]:[Number(word)];
    if (button===take) {
      ranges[code]=mergeRanges([...ranges[code],[Math.min(...choice),Math.max(...choice)]]);
      choice=[];
    }
    if (button===clear) choice=[];
    if (remove!=null) ranges[code].splice(Number(remove),1);
    draw();
    for (const tab of root.querySelectorAll("[data-code]")) tab.disabled=!!choice.length && tab.dataset.code!==code;
  };
  send.onclick=async()=>{
    send.disabled=true;
    send.setAttribute("aria-busy","true");
    let published=admin;
    try {
      for (const language of codes.filter(changed)) {
        const payload={language,link:+el.dataset.link,position:+el.dataset.position,
          ranges:ranges[language],revision:result.marks[language].revision};
        const response=await api(admin?"/api/admin/marks":"/api/marks",payload,admin?"PUT":"POST");
        if (!["approved","pending"].includes(response.status)) throw new Error();
        published=response.status==="approved";
        result.marks[language]={...result.marks[language],ranges:[...ranges[language]]};
      }
      if (root.isConnected && dialog.open) dialog.close();
      await done(published);
    } catch(err) {
      send.disabled=false;
      find(".message").textContent=t(note(err));
    } finally {send.removeAttribute("aria-busy");}
  };
  show("he");
}

export async function reviewMarks({item,t,dialog,modal,citation,done}) {
  const {language,link,position,id}=item;
  modal(t("reviewMarks"),`<section id="markReview">
    <p class="mark-title"><bdi>${esc(item.title)}</bdi> · ${citation} · ${languages[language]}</p>
    <div class="sample"><div class="loader"></div></div>
    <div class="message" role="alert"></div>
    <div class="actions"><button class="primary" disabled>${t("approve")}</button>
      <button class="danger">${t("reject")}</button></div>
    </section>`);
  const root=dialog.querySelector("#markReview");
  const accept=root.querySelector(".primary"),reject=root.querySelector(".danger"), message=root.querySelector(".message");
  const url="/api/admin/marks/"+id;
  const decide=async approve=>{
    const enabled=!accept.disabled;
    accept.disabled=reject.disabled=true;
    try {
      if(approve) await api(url+"/approve",{link,position});
      else await api(url,null,"DELETE");
      if (root.isConnected && dialog.open) dialog.close();
      await done(approve);
    } catch(err) {
      reject.disabled=false;
      accept.disabled=!enabled;
      message.textContent=t(note(err));
    }
  };
  reject.onclick=()=>decide(false);
  const sample=root.querySelector(".sample");
  try {
    const result=await api(`/api/passage/${link}?lang=${language}&position=${position}`);
    if (result.marks[language].revision!==item.revision) {
      sample.textContent=t("marksStale");
      return;
    }
    const preview=ranges=>`<div class="mark-preview" ${direction(language)}>${verseLines(result,language,t,ranges)}</div>`;
    sample.innerHTML=(result.marks[language].ranges.length ?
      `<small>${t("liveMarks")}</small>${preview(result.marks[language].ranges)}`:"")+
      `<small>${t("proposedMarks")}</small>${preview(item.ranges)}`;
    accept.disabled=false;
    accept.onclick=()=>decide(true);
  } catch {
    sample.textContent=t("unavailable");
  }
}
