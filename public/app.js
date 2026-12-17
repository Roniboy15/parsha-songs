import { previewPortions } from "./citations.js";
import { platform, uniqueUrls, universalLink } from "./platforms.js";
import { languages, translate, germanBooks } from "./i18n.js";
import { api, icon, escape as esc, media } from "./ui.js";

const $ = selector => document.querySelector(selector);
const main = $("#main"), dialog = $("#dialog");
const params = () => new URLSearchParams(location.search);
const adminPage = location.pathname.replace(/\/$/,"") === "/admin";
const supported = lang => Object.hasOwn(languages, lang);
const saved = localStorage.getItem("lang");
const browser = navigator.language.split("-")[0];
let lang = supported(saved) ? saved : supported(browser) ? browser : "de";
let loc = localStorage.getItem("cycle") === "israel" ? "israel" : "diaspora";
let library, current, selected, page, admin = false, listLimit = 12;
const t = (key, val) => translate(lang, key, val);
const name = p => lang === "he" ? p.name_he : p.name_en;
const book = b => lang === "he" ? library.books[b] || b : lang === "de" ? germanBooks[b] || b : b;
const lookup = id => library.portions.find(p => p.id === id);
const portionUrl = p => "/?p=" + p.id;
const norm = s => String(s || "").normalize("NFD").toLowerCase().replaceAll("sch","sh").replace(/[\p{M}‘’'־\s.,:–-]/gu, "");
const reference = s => s.book ? `${esc(book(s.book))} <bdi dir="ltr">${esc(s.numbers.replaceAll("-","–"))}</bdi>` : "";
const readingRange = ps => ({book:ps[0].bookName,numbers:ps[0].start + "–" + ps.at(-1).end});
const belongs = (r,p) => r.parasha_id===p.id && r.target_kind!=="tanach";
const isSelected = r => selected.some(p=>belongs(r,p));
const selectedSongs = () => library.songs.filter(s=>s.references.some(isSelected));
const findSong = article => library.songs.find(s=>s.id===Number(article.dataset.id));
const addButton = (label, cls="primary") => `<button class="${cls}" data-action="add">${icon("plus",20)}${label}</button>`;
const loading = '<div class="loader" role="status"></div>';
let toastTimeout;

function toast(msg) {
  clearTimeout(toastTimeout);
  $("#toast").textContent = msg;
  toastTimeout = setTimeout(() => $("#toast").textContent = "", 3000);
}
function shell() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "he" ? "rtl" : "ltr";
  $("#header").innerHTML = `
    <a class="brand" data-nav href="/" dir="ltr"><img src="/mark.svg" width="40" height="40" alt="">Parasha<span>Songs</span></a>
    <nav>${[["home","calendar","/"],["portions","book","/?view=portions"],["search","search","/?view=search"]].map(([key,i,url]) =>
      `<a data-nav href="${url}" ${page===key || (page==="detail" && key==="portions") ? 'aria-current="page"' : ""}>${icon(i)}${t(key)}</a>`).join("")}</nav>
    <div class="actions">
      <label class="lang">${icon("globe",19)}${lang==="he"?"עב":lang.toUpperCase()}${icon("down",15)}
        <select aria-label="${t("language")}" id="language">${Object.entries(languages).map(([code,label])=>`<option value="${code}" ${code===lang?"selected":""}>${label}</option>`).join("")}</select>
      </label>
      ${addButton(`<span>${t("add")}</span><span>${t("addShort")}</span>`)}
    </div>`;
  $("#footer").innerHTML = `<span dir="ltr">© ${new Date().getFullYear()} Parasha Songs</span>
    <div class="sources"><a href="https://www.hebcal.com/" target="_blank" rel="noopener">Hebcal</a> · <a href="https://www.sefaria.org/" target="_blank" rel="noopener">Sefaria</a></div>
    <label class="cycle">${icon("location",16)}${t(loc)}${icon("down",14)}
      <select id="cycle" aria-label="${t("calendar")}">${["diaspora","israel"].map(c=>`<option value="${c}" ${c===loc?"selected":""}>${t(c)}</option>`).join("")}</select>
    </label>`;
}

function hero() {
  const week = page === "home";
  const all = library.portions;
  const prev = all[(all.indexOf(selected[0])+all.length-1)%all.length];
  const next = all[(all.indexOf(selected.at(-1))+1)%all.length];
  const nameEn = selected.map(p=>p.name_en).join("–");
  const nameHe = selected.map(p=>p.name_he).join("־");
  const date = new Date(library.reading.date+"T12:00:00").toLocaleDateString(lang, {year:"numeric", month:"long",day:"numeric"});
  return `<section class="hero">
    <div class="eyebrow">${week ? t(library.reading.skipped ? "coming" : "week") : t("portion")}</div>
    <h1 class="${nameEn.length>10?"long":nameEn.length>8?"tight":""}">${lang==="he" ? nameHe : `${nameEn}<span lang="he" dir="rtl">${nameHe}</span>`}</h1>
    <div class="meta"><span>${icon("book")}${reference(readingRange(selected))}</span>
      ${week ? `<span>${icon("calendar")}${t("shabbat")}, ${date}</span>` : ""}</div>
    <div class="steps">
      <a href="${portionUrl(prev)}" aria-label="${t("previous")} · ${name(prev)}" data-nav>${icon("left",16)}${name(prev)}</a>
      <a href="${portionUrl(next)}" aria-label="${t("next")} · ${name(next)}" data-nav>${name(next)}${icon("right",16)}</a>
    </div>
  </section>`;
}

function cover(m) {
  return `<span class="art">${icon("music",26)}${m.image?`<img loading="lazy" src="${m.image}" referrerpolicy="no-referrer" alt="">`:""}</span>`;
}

function refLabel(r, context=true) {
  const p=lookup(r.parasha_id);
  return [context && p ? `<a href="${portionUrl(p)}" data-nav>${name(p)}</a>` : "",
    r.target_kind==="haftarah" ? t("haft") : "",
    r.source?.numbers ? reference(r.source) : esc(r.verse_ref)].filter(Boolean).join(' <i>·</i> ');
}

function orderedRefs(row) {
  if (page==="search") return row.references;
  return [...row.references].sort((a,b)=>Number(isSelected(b))-Number(isSelected(a)));
}

function songCard(row, open = false, context = false) {
  const m = media(row.urls[0]);
  const title = esc(row.song_title);
  const refs=orderedRefs(row);
  const subtitle=refs.map(r=>refLabel(r,context || !isSelected(r))).filter(Boolean);
  const lead=subtitle.slice(0,context?6:1);
  const remaining=subtitle.length-lead.length;
  return `<article class="song" data-id="${row.id}">
    <div class="song-top">
      <button type="button" class="cover-btn" data-action="listen" aria-label="${t("listen")} – ${title}">${cover(m)}</button>
      <div class="song-text"><h3><button dir="auto" data-action="toggle">${title}</button></h3>
        ${lead.length?`<div class="reference">${icon("book",16)}<span>${lead.join(" · ")}
        ${remaining?`<button class="rest" dir="ltr" data-action="toggle" aria-label="${t("verses")} +${remaining}">+${remaining}</button>`:""}</span></div>`:""}</div>
      <button type="button" class="listen" data-action="listen" aria-label="${t("choose")} – ${title}" aria-haspopup="dialog">
        ${icon("play",16)}<span>${t("listen")}</span>${icon("down",15)}</button>
      ${admin ? `<button class="danger" data-action="remove">${t("remove")}</button>` : ""}
      <button class="toggle" data-action="toggle" aria-label="${t("verses")} · ${title}" aria-expanded="${open}" aria-controls="v${row.id}">${icon("down",21)}</button>
    </div>
    <div class="passage" id="v${row.id}" ${open?"":"hidden"}></div>
  </article>`;
}

function loadPassage(el) {
  if (el.innerHTML) return;
  const row=findSong(el.closest("article"));
  const refs=orderedRefs(row);
  el.innerHTML=refs.map(r=>`<section class="citation">
    ${refs.length>1?`<div class="reference">${icon("book",16)}<span>${refLabel(r)}</span></div>`:""}
    <div class="verse-text" data-link="${r.id}" data-position="${r.position}">
      ${r.source.ref ? loading : `<p class="notice">${esc(r.verse_ref) || t("missing")}</p>`}
    </div></section>`).join("")+
    (refs.some(r=>lookup(r.parasha_id)) ? `<button class="link extend" data-action="extend">${icon("plus",15)}${t("extra")}</button>`:"");
  for (const child of el.querySelectorAll(".verse-text:has(.loader)")) loadVerse(child);
}

async function loadVerse(el) {
  el.innerHTML=loading;
  try {
    const result=await api(`/api/passage/${el.dataset.link}?lang=${lang}&position=${el.dataset.position}`);
    if (!el.isConnected) return;
    const lines = key => result.verses.map(v =>
      `<span><sup dir="ltr">${esc(v.number)}</sup>${esc(v[key] || t("untranslated"))}</span>`).join(" ");
    el.innerHTML = `<div class="columns">
      ${lang!=="he"?`<div class="translated"><p>${lines("translation")}</p></div>` : ""}
      <div class="original" dir="rtl" lang="he"><p>${lines("text")}</p></div>
    </div><div class="credit"><a target="_blank" rel="noopener" href="${esc(result.url)}" title="${esc(result.credits.join(" · "))}">${t("source")} · Sefaria ${icon("external",12)}</a></div>`;
  } catch {
    el.innerHTML = `<p class="notice">${t("unavailable")} <button class="link" data-action="retryVerse">${t("retry")}</button></p>`;
  }
}

function details() {
  const rows = selectedSongs();
  const more = library.songs.filter(s=>!rows.includes(s) && lookup(s.parasha_id))
    .sort((a,b)=>Number(lookup(b.parasha_id).book===selected[0].book)-Number(lookup(a.parasha_id).book===selected[0].book))
    .slice(0,3);
  main.innerHTML = hero() + `<div class="heading"><h2>${t("songs")} <span class="count">${rows.length}</span></h2>
    <button class="share" data-action="share">${icon("share",18)}${t("share")}</button></div>
    ${rows.length ? rows.map((r,i)=>songCard(r, i===0, selected.length>1)).join("") + addButton(t("another"), "another") :
      `<div class="empty">${icon("music",31)}<h3>${t("noSongs")}</h3>${addButton(t("add"))}</div>`}
    ${more.length ? `<div class="heading explore"><h2>${t("discover")}</h2><a class="link" data-nav href="?view=search">${t("all")} ${icon("arrow",17)}</a></div>
      <div class="suggestions">${more.map(s=>`<a class="suggestion" data-nav href="?p=${s.parasha_id}&song=${s.id}">${cover(media(s.song_url))}<div><b dir="auto">${esc(s.song_title)}</b><small>${name(lookup(s.parasha_id))}</small></div>${icon("right",16)}</a>`).join("")}</div>` : ""}`;
  const wanted = Number(params().get("song"));
  const linked = rows.find(s=>s.submissions.some(item=>item.id===wanted));
  const article = linked && $(`article[data-id="${linked.id}"]`);
  if (article) {
    for (const el of main.querySelectorAll("article")) setOpen(el, el===article);
    article.scrollIntoView({block:"center"});
  } else if (rows.length) loadPassage($(".passage"));
}

function setOpen(article, open) {
  article.querySelector(".toggle").setAttribute("aria-expanded",open);
  const el = article.querySelector(".passage");
  el.hidden = !open;
  if (open) loadPassage(el);
}

function browse() {
  const songs = page==="search";
  main.innerHTML = `<section class="browse">
    <h1>${t(page)}${songs?` <span class="count">${library.songs.length}</span>`:""}</h1>
    <div class="filters"><label class="input">${icon("search",21)}
      <input type="search" id="query" aria-label="${t(page)}" placeholder="${t(songs?"searchHint":"portionHint")}" value="${esc(params().get("q"))}" autocomplete="off"></label>
      ${songs ? "" : `<label class="only"><input type="checkbox" id="only">${t("only")}</label>`}</div>
    </section><div id="results"></div>`;
  $("#query").oninput = () => {
    const query = params();
    if ($("#query").value) query.set("q",$("#query").value); else query.delete("q");
    history.replaceState(null,"","?"+query);
    listLimit=12;
    results();
  };
  if (!songs) $("#only").onchange = results;
  results();
}
function results() {
  const query = norm($("#query").value);
  const includes = (...fields) => fields.some(f=>norm(f).includes(query));
  const names = p => p ? [p.name_he,p.name_en,p.book_he,p.book_en,book(p.bookName),p.name_en.replaceAll("sh","sch").replaceAll("V","W")] : [];
  let html = "";
  if (page==="search") {
    const rows = library.songs.filter(s => includes(s.song_title) || s.references.some(r=>includes(
      r.hebrew,...names(lookup(r.parasha_id)),r.verse_ref, r.source.book+" "+r.source.numbers,
      book(r.source.book)+" "+r.source.numbers,library.books[r.source.book]+" "+r.source.numbers)));
    html = rows.slice(0,listLimit).map(s=>songCard(s,false,true)).join("");
    if (rows.length > listLimit) html += `<button class="another" data-action="more">${t("more")} ${icon("down")}</button>`;
  } else {
    const groups = new Map();
    for (const p of library.portions) {
      const n = library.songs.filter(s=>s.references.some(r=>belongs(r,p))).length;
      if (!includes(...names(p)) || ($("#only").checked && !n)) continue;
      const key = p.bookName;
      groups.set(key,(groups.get(key)||"")+`<a data-nav class="portion" href="${portionUrl(p)}">
        <strong>${name(p)}</strong>${lang!=="he"?`<span lang="he">${p.name_he}</span>`:""}
        <small>${icon("music",14)}${n}</small></a>`);
    }
    html = [...groups].map(([b,group])=>`<h2>${book(b)}</h2><div class="grid">${group}</div>`).join("");
  }
  $("#results").innerHTML = html || `<div class="empty">${t("noResults")}</div>`;
}

function modal(title, html) {
  dialog.innerHTML = `<div class="modal-head"><h2 id="dialogTitle">${title}</h2>
    <button data-action="close" aria-label="${t("close")}">${icon("close",22)}</button></div>${html}`;
  if (!dialog.open) dialog.showModal();
}
function platformAnchor(service, url, description="") {
  const p=media(url);
  if (!p.href) return "";
  const label=service || p.service || new URL(url).hostname;
  const symbol=label==="Spotify" || label==="YouTube" ? label : label==="YouTube Music" ? "YouTube" : "music";
  return `<a class="platform" href="${p.href}" target="_blank" rel="noopener noreferrer">
    <span class="platform-icon ${label==="Apple Music"?"apple":label==="Zing"?"zing":""}">${label==="Zing"?"Z":icon(symbol,23)}</span>
    <span><b dir="auto">${esc(label)}</b>${description?`<small>${esc(description)}</small>`:""}</span>${icon("external",16)}</a>`;
}

async function choosePlatform(row) {
  const universal=universalLink(row.urls);
  const term=encodeURIComponent(row.song_title);
  const searches=[
    ["Spotify","https://open.spotify.com/search/"+term],
    ["Apple Music","https://music.apple.com/us/search?term="+term],
    ["YouTube","https://www.youtube.com/results?search_query="+term]
  ];
  modal(t("choose"),`<div class="now">${cover(media(row.urls[0]))}<strong dir="auto">${esc(row.song_title)}</strong></div>
    <div id="platforms"></div>`);
  const slot=$("#platforms");
  function draw(found=[], searching=false) {
    const originals=new Set(row.urls.map(u=>platform(u).service));
    const matched=found.filter(u=>platform(u) && !originals.has(platform(u).service));
    const urls=uniqueUrls([...row.urls,...matched]);
    const services=new Set(urls.map(u=>platform(u).service));
    const missing=searches.filter(([service])=>!services.has(service));
    slot.innerHTML=urls.map(url=>platformAnchor(null,url,matched.includes(url)?t("matched"):"")).join("")+
      (searching ? `<div class="finding" role="status"><div class="loader"></div>${t("matching")}</div>`:"")+
      (universal && (missing.length || matched.length) ?
        `<a class="universal" target="_blank" rel="noopener noreferrer" href="${esc(universal)}">
          ${t("match")} · MusicLink ${icon("external",15)}</a>`:"")+
      (missing.length?`<h3 class="by-title">${t("byTitle")}</h3><div class="search-services">${missing.map(([label,url])=>
        `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon("search",14)}${label}</a>`).join("")}</div>`:"");
  }
  const lookup=library.canResolve && universal;
  draw([],lookup);
  if (!lookup) return;
  try {
    const source=row.submissions.find(group=>universalLink(group.urls)===universal);
    const {urls}=await api("/api/platforms/"+(source?.id || row.id),null,"GET",33000);
    if (slot.isConnected) draw(urls);
  } catch { if (slot.isConnected) draw(); }
}

function addSong(existing) {
  const optional = `<small>(${t("optional")})</small>`;
  const initial=existing && orderedRefs(existing).find(r=>lookup(r.parasha_id));
  modal(t(existing?"extra":"add"),`<form id="submitSong">
    ${existing ? `<div class="existing">
      <strong dir="auto">${esc(existing.song_title)}</strong>
      <small>${listRefs(orderedRefs(existing))}</small>
      <small>${existing.urls.map(u=>esc(platform(u).service || new URL(u).hostname)).join(" · ")}</small></div>` :
      `<label>${t("title")}<input name="title" maxlength="200" required dir="auto" autofocus></label>`}
    <div class="url-group">
      ${existing ? "" : `<label>${t("url")} ${optional}<input type="url" name="url" maxlength="2048" placeholder="https://…" dir="ltr"></label>
      <small>${t("linkHelp")}</small>`}
      <div id="extraUrls"></div>
      <button type="button" class="link" id="newUrl">${icon("plus",16)}${t("moreLinks")}</button>
    </div>
    <div id="entries"></div>
    <button type="button" class="link" id="newRef">${icon("plus",17)}${t("addVerse")}</button>
    <div class="message" role="alert"></div>
    <button class="primary" type="submit">${icon("plus",19)}${t(existing?"submitExtra":"submit")}</button>
    ${admin?"":`<small>${t("explain")}</small>`}
  </form>`);
  const form=$("#submitSong"), fields=form.elements, entries=$("#entries");
  const message=form.querySelector(".message");
  const update=()=>{
    $("#newUrl").hidden=$("#extraUrls").children.length>=8;
    $("#newRef").hidden=entries.children.length>=40;
    form.querySelector("[type=submit]").disabled=!!existing && !entries.children.length && !$("#extraUrls").children.length;
    for (const group of entries.children) {
      const p=lookup(group.querySelector("select").value);
      const haft=group.querySelector(":checked[type=radio]").value==="haftarah";
      const r=haft ? p.haftarot.diaspora[0].name : p.start;
      const input=group.querySelector(".ref");
      input.placeholder=t("range",r.match(/\d+:\d+/)?.[0] || "1:1");
      input.setCustomValidity("");
      input.required=!!existing || entries.children.length>1;
      group.querySelector(".opt").hidden=input.required;
      const predicted=haft ? [] : previewPortions(library.portions,p,input.value);
      group.querySelector(".hint").innerHTML=haft ? esc(r.replace(p.haftBook,book(p.haftBook))) :
        predicted.length ? esc(t("appears",predicted.map(name).join(" · "))) : reference(readingRange([p]));
    }
  };
  const removeBtn=`<button type="button" class="discard" aria-label="${t("remove")}">${icon("close",18)}</button>`;
  let index=0;
  function addEntry(p, kind="parasha", value="") {
    const idx=index++;
    const group=document.createElement("div");
    group.className="entry";
    group.innerHTML=`<div class="entry-label"><label for="part${idx}">${t("portion")}</label>${idx || existing?removeBtn:""}</div>
      <select name="portion${idx||""}" id="part${idx}">${library.portions.map(item=>`<option value="${item.id}" ${item===p?"selected":""}>${name(item)}${lang==="he"?"":" · "+item.name_he}</option>`).join("")}</select>
      <div class="switch">
        ${["parasha","haftarah"].map(k=>`<label><input type="radio" name="kind${idx||""}" value="${k}" ${kind===k?"checked":""}>${t(k==="parasha"?"portion":"haft")}</label>`).join("")}
      </div>
      <label>${t("ref")} <span class="opt">${optional}</span>
        <input class="ref" name="ref${idx||""}" maxlength="240" dir="ltr" aria-describedby="hint${idx}" value="${esc(value)}"></label>
      <small class="hint" id="hint${idx}"></small>
      ${!idx?`<small>${t("citeHelp")}</small>`:""}`;
    entries.append(group);
    if (idx || existing) {
      group.querySelector(".discard").onclick=()=>{group.remove();update();};
      group.querySelector(".ref").focus();
    }
    update();
  }
  if (!existing) addEntry(selected[0]);
  else update();
  $("#newRef").onclick=()=>{
    const previous=entries.lastElementChild;
    if (previous) addEntry(lookup(previous.querySelector("select").value),previous.querySelector("input:checked").value);
    else addEntry(lookup(initial.parasha_id),initial.target_kind);
  };
  $("#newUrl").onclick=()=>{
    const line=document.createElement("div");
    line.innerHTML=`<input type="url" required maxlength="2048" dir="ltr" placeholder="https://…" aria-label="${t("url")}">${removeBtn}`;
    $("#extraUrls").append(line);
    line.querySelector(".discard").onclick=()=>{line.remove();update();};
    line.querySelector("input").focus();
    update();
  };
  form.oninput=()=>{message.textContent="";update();};
  form.onsubmit=async e=>{
    e.preventDefault();
    const song={title:existing?.song_title || fields.title.value.trim(), external_url:fields.url?.value.trim() || null,
      urls:[...form.querySelectorAll("#extraUrls input")].map(el=>el.value.trim())};
    const references=[...entries.children].map(group=>({
      parasha_id:group.querySelector("select").value,
      target_kind:group.querySelector("input:checked").value,
      verse_ref:group.querySelector(".ref").value.trim() || null
    }));
    const submit=form.querySelector("[type=submit]");
    submit.disabled=true;
    message.textContent="";
    try {
      const response=await api("/api/links",{song,references,existing_link_id:existing?.id});
      if (form.isConnected && dialog.open) modal(t("thanks"),`<p>${t(response.status==="approved"?"published":"thanksText")}</p>
        <button class="primary" data-action="close">${t("close")}</button>`);
      if (response.status==="approved") await init();
    } catch(err) {
      const key={"invalid-reference":"invalidRef","duplicate":"duplicate","conflicting-songs":"conflict","too-many-references":"tooMany"}[err.message];
      const field=entries.children[err.index]?.querySelector(".ref");
      const text=t(key || (err.status===429?"wait":err.status===400?"invalid":"error"));
      if (field) {
        field.focus();
        field.setCustomValidity(text);
        field.reportValidity();
      } else message.textContent=text;
    } finally {submit.disabled=false;}
  };
}

function listRefs(refs) {
  return refs.map(r=>[lookup(r.parasha_id)?name(lookup(r.parasha_id)):r.parasha_id,
    r.target_kind==="haftarah"?t("haft"):"",r.verse_ref].filter(Boolean).map(esc).join(" · ")).join("<br>");
}

async function showAdmin() {
  main.innerHTML = loading;
  admin = await api("/api/admin/verify").then(()=>true).catch(()=>false);
  if (!admin) {
    main.innerHTML = `<form id="login"><h2>${t("review")}</h2>
      <label>Admin Token<input name="token" type="password" autocomplete="current-password" required></label>
      <div role="alert"></div><button class="primary">${t("login")}</button></form>`;
    $("#login").onsubmit = async e => {
      e.preventDefault();
      try {
        await api("/api/admin/login",{ token:e.target.elements.token.value });
        await showAdmin();
      } catch { toast(t("failedLogin")); }
    };
    return;
  }
  const [pending,stats] = await Promise.all([api("/api/admin/links/pending"),api("/api/stats")]);
  main.innerHTML = `<div class="heading"><h2>${t("review")}</h2><button class="link" data-action="logout">${t("logout")}</button></div>
    <p>${t("visits")} ${stats.total} · ${t("today")} ${stats.today} · ${t("unique")} ${stats.unique}</p>
    <h3>${t("pending")} (${pending.length})</h3>
    ${pending.map(s=>`<article class="review" data-id="${s.id}">
      <strong>${esc(s.song_title)}</strong><p>${listRefs(s.references)}</p>
      ${s.urls.map(u=>platformAnchor(null,u)).join("")}
      <div class="actions"><button class="primary" data-action="approve">${t("approve")}</button>
      <button class="danger" data-action="reject">${t("reject")}</button></div></article>`).join("")}
    <h3>${t("all")}</h3><input id="query" type="search" placeholder="${t("searchHint")}"><div id="results"></div>`;
  $("#query").oninput = results;
  results();
}

async function render() {
  current = library.reading.ids.map(lookup);
  const p = lookup(params().get("p"));
  page = adminPage ? "search" : ["search","portions"].includes(params().get("view")) ? params().get("view") :
    p && !(current.length===1 && current[0]===p) ? "detail" : "home";
  selected = page==="detail" ? [p] : current;
  listLimit = 12;
  shell();
  document.title = (adminPage ? t("review") : ["home","detail"].includes(page) ? selected.map(name).join("–") : t(page)) + " · Parasha Songs";
  if (adminPage) await showAdmin();
  else if (["home","detail"].includes(page)) details();
  else browse();
}

async function init() {
  try {
    library = await api("/api/library?loc="+loc);
    await render();
  } catch (err) {
    console.error(err);
    main.innerHTML = `<div class="empty"><p>${t(err.status===429?"wait":"error")}</p><button class="primary" data-action="retry">${t("retry")}</button></div>`;
  }
}
async function share() {
  const url = new URL(location.href);
  if (page==="home" && selected.length===1) url.searchParams.set("p",selected[0].id);
  if (navigator.share) {
    try { await navigator.share({ title:document.title,url:url.href }); return; }
    catch(err) { if (err.name==="AbortError") return; }
  }
  try { await navigator.clipboard.writeText(url.href); toast(t("copied")); }
  catch { modal(t("copy"), `<input readonly dir="ltr" value="${esc(url.href)}">`); dialog.querySelector("input").select(); }
}
document.addEventListener("click",async e=>{
  const link=e.target.closest("a[data-nav]");
  if (link && !adminPage && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    history.pushState(null,"",link.href);
    window.scrollTo(0,0);
    await render();
    if (page==="search" || page==="portions") $("#query").focus({preventScroll:true});
    return;
  }
  const btn=e.target.closest("[data-action]");
  if (!btn) return;
  const action=btn.dataset.action, article=btn.closest("article"), id=article?.dataset.id;
  try {
    switch (action) {
      case "add": addSong(); break;
      case "close": dialog.close(); break;
      case "share": await share(); break;
      case "toggle": setOpen(article,article.querySelector(".passage").hidden); break;
      case "listen": await choosePlatform(findSong(article)); break;
      case "extend": addSong(findSong(article)); break;
      case "retryVerse": await loadVerse(btn.closest(".verse-text")); break;
      case "more": listLimit+=12; results(); break;
      case "retry": main.innerHTML=loading; await init(); break;
      case "approve": case "reject":
        btn.disabled=true;
        await api(`/api/admin/links/${id}/${action}`,{});
        await init(); break;
      case "remove": {
        const song=findSong(article);
        modal(t("remove"),`<p>${t("removeGroup")}</p>${song.submissions.map(group=>
          `<button class="remove-entry" data-action="removeEntry" data-link="${group.id}">${listRefs(group.references)}<br>${group.urls.map(url=>esc(platform(url).service || new URL(url).hostname)).join(" · ")}</button>`).join("")}`);
        break;
      }
      case "removeEntry":
        if (confirm(t("removeConfirm"))) {
          await api("/api/links/"+btn.dataset.link,null,"DELETE");
          dialog.close();
          await init();
        }
        break;
      case "logout": await api("/api/admin/logout",{}); location.replace("/"); break;
    }
  } catch (err) {
    btn.disabled=false;
    toast(t(err.status===429?"wait":"error"));
  }
});
document.addEventListener("change",event=>{
  if (event.target.id==="language") {
    const open = [...main.querySelectorAll(".passage:not([hidden])")].map(el=>el.id);
    lang=event.target.value;
    localStorage.setItem("lang",lang);
    render().then(()=>{
      for (const id of open) {
        const el=document.getElementById(id);
        if(el?.hidden) setOpen(el.closest("article"),true);
      }
    });
  }
  if (event.target.id==="cycle") {
    loc=event.target.value;
    localStorage.setItem("cycle",loc);
    init();
  }
});
document.addEventListener("error",e=>{ if(e.target.matches?.(".art img")) e.target.remove(); },true);
window.addEventListener("popstate",()=>{ dialog.close(); render(); });
init();
