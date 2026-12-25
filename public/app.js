import {ownerTools,setupOwnerTools,playlistLinks} from "./management.js";
import {clearDraft,loadDraft,trackDraft} from "./song-draft.js";
import {editMarks,reviewMarks,verseLines} from "./mark-editor.js";
import { artistKey,setupArtists } from "./artists.js";
import {displayName,nameVariants,searchableNames} from "./song-names.js";
import {nameField,setupNames,readNames} from "./name-fields.js";
import { showStatistics } from "./statistics.js";
import { haftarahPortions, previewPortions, tanachReferences } from "./citations.js";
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
let lang = supported(saved) ? saved : supported(browser) ? browser : "en";
let loc = localStorage.getItem("cycle") === "israel" ? "israel" : "diaspora";
let library, current, selected, page, admin = false, editor = false, listLimit = 12;
const staff=()=>admin || editor;
const t = (key, val) => translate(lang, key, val);
const songName = (song,field="title") => displayName(song,field,lang);
const name = p => lang === "he" ? p.name_he : p.name_en;
const book = b => lang === "he" ? library.books[b] || b : lang === "de" ? germanBooks[b] || b : b;
const lookup = id => library.portions.find(p => p.id === id);
const portionUrl = p => "/?p=" + p.id;
const norm = s => String(s || "").normalize("NFD").toLowerCase().replaceAll("sch","sh").replace(/[\p{M}‘’'־\s.,:–-]/gu, "");
const reference = s => s.book ? `${esc(book(s.book))} <bdi dir="ltr">${esc(s.numbers.replaceAll("-","–"))}</bdi>` : "";
const readingRange = ps => ({book:ps[0].bookName,numbers:ps[0].start + "–" + ps.at(-1).end});
const belongs = (r,p) => (r.parasha_id===p.id && r.target_kind==="parasha") || r.haftIds.includes(p.id);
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
    <a class="brand" data-nav href="${staff()?"/?view=home":"/"}" dir="ltr"><img src="/mark.svg" width="40" height="40" alt="">Parasha<span>Songs</span></a>
    <nav>${[["home","calendar",staff()?"/?view=home":"/"],["portions","book","/?view=portions"],["search","search","/?view=search"]].map(([key,i,url]) =>
      `<a data-nav href="${url}" ${page===key || (page==="detail" && key==="portions") ? 'aria-current="page"' : ""}>${icon(i)}${t(key)}</a>`).join("")}</nav>
    <div class="actions">
      <label class="lang">${icon("globe",19)}${lang==="he"?"עב":lang.toUpperCase()}${icon("down",15)}
        <select aria-label="${t("language")}" id="language">${Object.entries(languages).map(([code,label])=>`<option value="${code}" ${code===lang?"selected":""}>${label}</option>`).join("")}</select>
      </label>
      ${addButton(`<span>${t("add")}</span><span>${t("addShort")}</span>`)}
    </div>`;
  $("#footer").innerHTML = `<div class="copyright"><span dir="ltr">© ${new Date().getFullYear()} Parasha Songs</span>
      <button type="button" data-action="about" aria-haspopup="dialog">${t("about")}</button></div>
    <div class="sources"><a href="https://www.hebcal.com/" target="_blank" rel="noopener">Hebcal</a> · <a href="https://www.sefaria.org/" target="_blank" rel="noopener">Sefaria</a></div>
    <button class="report-link" data-action="report" aria-haspopup="dialog">${icon("mail",16)}${t("report")}</button>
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
  return `<section class="hero" data-book="${selected[0].book}">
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
  const ids=r.haftIds.length ? r.haftIds : [r.parasha_id];
  const links=ids.map(lookup).filter(p=>p && (context || ids.length>1 || !selected.includes(p)))
    .map(p=>`<a href="${portionUrl(p)}" data-nav>${name(p)}</a>`);
  return [r.haftIds.length ? t("haft") : "",links.join(", "),
    r.source?.numbers ? reference(r.source) : esc(r.verse_ref)].filter(Boolean).join(' <i>·</i> ');
}

function orderedRefs(row) {
  if (page==="search") return row.references;
  return [...row.references].sort((a,b)=>Number(isSelected(b))-Number(isSelected(a)));
}

function reviewNames(row,field) {
  return nameVariants(row,field).map(value=>`<bdi>${esc(value)}</bdi>`).join(" / ");
}

function credits(row,review=false) {
  const render=key=>review ? reviewNames(row,key) : `<bdi>${esc(songName(row,key))}</bdi>`;
  const singer=songName(row,"singer"), composer=songName(row,"composer");
  if (artistKey(singer) && artistKey(singer)===artistKey(composer) &&
      (!review || render("singer")===render("composer"))) {
    return `<div class="byline"><span>${t("bothRoles")} · ${render("singer")}</span></div>`;
  }
  const parts=["singer","composer"].filter(k=>songName(row,k)).map(k=>`<span>${t(k)} · ${render(k)}</span>`);
  return parts.length?`<div class="byline">${parts.join("")}</div>`:"";
}

function songCard(row, open = false, context = false) {
  const m = media(row.urls[0]);
  const title = esc(songName(row));
  const refs=orderedRefs(row);
  const subtitle=refs.map(r=>refLabel(r,context || !isSelected(r))).filter(Boolean);
  const lead=subtitle.slice(0,context?6:1);
  const remaining=subtitle.length-lead.length;
  return `<article class="song" data-id="${row.id}">
    <div class="song-top">
      <button type="button" class="cover-btn" data-action="listen" aria-label="${t("listen")} – ${title}">${cover(m)}</button>
      <div class="song-text"><h3><button dir="auto" data-action="toggle">${title}</button></h3>${credits(row)}
        ${lead.length?`<div class="reference">${icon("book",16)}<span>${lead.join(" · ")}
        ${remaining?`<button class="rest" dir="ltr" data-action="toggle" aria-label="${t("verses")} +${remaining}">+${remaining}</button>`:""}</span></div>`:""}</div>
      <button type="button" class="listen" data-action="listen" aria-label="${t("choose")} – ${title}" aria-haspopup="dialog">
        ${icon("play",16)}<span>${t("listen")}</span>${icon("down",15)}</button>
      <button class="toggle" data-action="toggle" aria-label="${t("verses")} · ${title}" aria-expanded="${open}" aria-controls="v${row.id}">${icon("down",21)}</button>
    </div>
    ${staff() ? `<div class="admin-actions"><button class="link" data-action="edit">${t("edit")}</button>
      ${admin?`<button class="danger" data-action="remove">${t("hide")}</button>`:""}</div>` : ""}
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
    (!staff() ? `<button class="link extend" data-action="extend">${icon("plus",15)}${t("extra")}</button>`:"");
  for (const child of el.querySelectorAll(".verse-text:has(.loader)")) loadVerse(child);
}

// A language switch re-renders expanded cards. Share in-flight reads and
// reuse recent passages only within this library snapshot.
const passageCache=new Map();
function readPassage(el) {
  const key=`/api/passage/${el.dataset.link}?lang=${lang}&position=${el.dataset.position}&marks=1`;
  const cached=passageCache.get(key);
  if (cached && cached.expires>Date.now()) return cached.promise;
  if (passageCache.size>=96) passageCache.delete(passageCache.keys().next().value);
  const promise=api(key).catch(error=>{
    if (passageCache.get(key)?.promise===promise) passageCache.delete(key);
    throw error;
  });
  passageCache.set(key,{promise,expires:Date.now()+60000});
  return promise;
}

async function loadVerse(el) {
  el.innerHTML=loading;
  try {
    const result=await readPassage(el);
    if (!el.isConnected) return;
    el.passage=result;
    el.innerHTML = `<div class="columns">
      ${lang!=="he"?`<div class="translated"><p>${verseLines(result,lang,t)}</p></div>` : ""}
      <div class="original" dir="rtl" lang="he"><p>${verseLines(result,"he",t)}</p></div>
    </div><div class="credit"><a target="_blank" rel="noopener" href="${esc(result.url)}" title="${esc(result.credits.join(" · "))}">${t("source")} · Sefaria ${icon("external",12)}</a>
      <button class="mark-link" data-action="mark" aria-haspopup="dialog">${icon("marker",14)}${t("markWords")}</button></div>`;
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
    ${playlistLinks(selected,library.playlists,t,name)}
    ${rows.length ? rows.map((r,i)=>songCard(r, i===0, selected.length>1)).join("") + addButton(t("another"), "another") :
      `<div class="empty">${icon("music",31)}<h3>${t("noSongs")}</h3>${addButton(t("add"))}</div>`}
    ${more.length ? `<div class="heading explore"><h2>${t("discover")}</h2><a class="link" data-nav href="?view=search">${t("all")} ${icon("arrow",17)}</a></div>
      <div class="suggestions">${more.map(s=>`<a class="suggestion" data-nav href="?p=${s.parasha_id}&song=${s.id}">${cover(media(s.song_url))}<div><b dir="auto">${esc(songName(s))}</b><small>${name(lookup(s.parasha_id))}</small></div>${icon("right",16)}</a>`).join("")}</div>` : ""}`;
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
    const rows = library.songs.filter(s => includes(...searchableNames(s)) || s.references.some(r=>includes(
      r.hebrew,...names(lookup(r.parasha_id)),...r.haftIds.flatMap(id=>names(lookup(id))),r.verse_ref, r.source.book+" "+r.source.numbers,
      ...(r.source.book==="Psalms"?["Tehillim "+r.source.numbers,"Tehilim "+r.source.numbers]:[]),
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
    html = [...groups].map(([b,group])=>`<h2 class="book-title" data-book="${library.portions.find(p=>p.bookName===b).book}">${book(b)}</h2><div class="grid">${group}</div>`).join("");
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
  const term=encodeURIComponent([songName(row),songName(row,"singer")].filter(Boolean).join(" "));
  const searches=[
    ["Spotify","https://open.spotify.com/search/"+term],
    ["Apple Music","https://music.apple.com/us/search?term="+term],
    ["YouTube","https://www.youtube.com/results?search_query="+term]
  ];
  modal(t("choose"),`<div class="now">${cover(media(row.urls[0]))}<strong dir="auto">${esc(songName(row))}</strong></div>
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

function about() {
  modal(t("aboutTitle"),`<p>${t("aboutText")}</p><p>${t("aboutNote")}</p>
    <button class="link" data-action="note">${icon("mail",16)}${t("report")}</button>
    <section class="join"><h3>${t("becomeEditor")}</h3><p>${t("joinHelp")}</p>
      <button class="link" data-action="apply">${t("apply")}${icon("arrow",16)}</button></section>`);
}

function reportProblem(note=false,application=false) {
  const categories=[["verse","reportVerse"],["link","reportLink"],["song","reportSong"],["site","reportSite"],["other","reportOther"]];
  const songs=[...library.songs].sort((a,b)=>songName(a).localeCompare(songName(b),lang));
  modal(t(application?"becomeEditor":"report"),`<form id="reportForm">
    ${application?`<label>${t("personName")}<input name="person" maxlength="100" required autocomplete="name" dir="auto"></label>
      <label>${t("email")}<input name="email" type="email" maxlength="254" dir="ltr" autocomplete="email" required></label>
      <small>${t("applyPrivacy")}</small>` : `
    <label>${t("reportCategory")}
      <select name="category">${categories.map(([id,key])=>`<option value="${id}">${t(key)}</option>`).join("")}</select>
    </label>
    <label>${t("reportWhich")} <small>(${t("optional")})</small>
      <select name="songId"><option value="">${t("reportNone")}</option>
        ${songs.map(s=>`<option dir="auto" value="${s.id}" ${String(s.id)===params().get("song")?"selected":""}>${esc([songName(s),songName(s,"singer")].filter(Boolean).join(" · "))}</option>`).join("")}
      </select>
    </label>
    <label>${t("reportText")}
      <textarea name="message" rows="5" dir="auto" minlength="10" maxlength="1200" required aria-describedby="reportHint"></textarea>
      <small id="reportHint">${t("reportHint")}</small>
    </label>`}
    <label class="report-trap" aria-hidden="true">Website<input name="website" autocomplete="off" tabindex="-1"></label>
    <div class="message" role="alert"></div>
    <button class="primary" type="submit" disabled>${t(application?"sendApplication":"reportSend")}</button>
  </form>`);
  const form=$("#reportForm"), fields=form.elements, button=form.querySelector("[type=submit]");
  if (!application && (note || !fields.songId.value)) fields.category.value="other";
  const status=form.querySelector(".message");
  let token;
  async function prepare() {
    button.disabled=true;
    try {
      const info=await api("/api/reports/token");
      token=info.token;
      setTimeout(()=>{button.disabled=false;},info.wait);
    } catch {
      status.textContent=t("reportUnavailable");
    }
  }
  prepare();
  form.onsubmit=async event=>{
    event.preventDefault();
    if (button.disabled || !token) return;
    button.disabled=true;
    status.textContent="";
    const {category,songId,message,website}=fields;
    try {
      const data=application ? {category:"editor",name:fields.person.value.trim(),email:fields.email.value.trim()} :
        {category:category.value,songId:Number(songId.value)||null,message:message.value.trim()};
      const result=await api("/api/reports",{...data,website:website.value,token},"POST",55000);
      if (form.isConnected && dialog.open) modal(t("thanks"),`<p>${t(application?"applied":result.delivery==="inbox"?"reportReceived":"reportSent")}</p>
        <button class="primary" data-action="close">${t("close")}</button>`);
    } catch (error) {
      const key={400:application?"applicationInvalid":"reportInvalid",409:"reportDuplicate",429:"reportLimit",403:"retry"}[error.status];
      status.textContent=t(key || "reportUnavailable");
      if (error.status===403) prepare();
      else button.disabled=error.status===429;
    }
  };
}

const otherBook=id=>library.tanach.find(b=>b.id===id);
const sourceId=r=>r?.target_kind==="tehilim" ? "psalms" : r?.parasha_id;

function bookOptions(selectedId) {
  const torah=new Map(library.portions.map(p=>[p.book,p.bookName]));
  const selectedBook=lookup(selectedId)?.book || selectedId;
  const group=(label,entries)=>`<optgroup label="${esc(t(label))}">${entries.map(([id,title])=>
    `<option value="${esc(id)}" ${id===selectedBook?"selected":""}>${esc(book(title))}</option>`).join("")}</optgroup>`;
  return `<option value="">${t("chooseBook")}</option>`+group("Torah",[...torah])+
    ["Prophets","Writings"].map(section=>group(section,library.tanach
      .filter(b=>b.section===section).map(b=>[b.id,b.title_en]))).join("");
}

function portionOptions(selectedId) {
  const groups=new Map();
  for (const p of library.portions) {
    const title=lang==="he"? p.book_he : p.book_en.split(" / ")[0]+" · "+p.book_he;
    if (!groups.has(title)) groups.set(title,[]);
    groups.get(title).push([p.id,name(p)]);
  }
  const option=([id,label])=>`<option value="${esc(id)}" ${selectedId===id?"selected":""}>${esc(label)}</option>`;
  return option(["",t("unassigned")])+[...groups].map(([label,items])=>
    `<optgroup label="${esc(label)}">${items.map(option).join("")}</optgroup>`).join("");
}

function addSong(existing, editing=false, pending=false) {
  const extending=existing && !editing;
  const locked=editing && pending && existing.shared;
  const optional = `<small>(${t("optional")})</small>`;
  const initial=existing && orderedRefs(existing).find(r=>lookup(r.parasha_id) || otherBook(sourceId(r)));
  const draft=existing ? null : loadDraft();
  const field=id=>nameField(id,existing || (draft && {...draft,song_title:draft.title}),locked,t);
  modal(t(editing?"edit":extending?"extra":"add"),`<form id="submitSong">
    ${existing?"":`<div class="draft" hidden><small>${t(draft?"draftRestored":"draftSaved")}</small><button type="button">${t("discardDraft")}</button></div>`}
    ${extending ? `<div class="existing">
      <strong dir="auto">${esc(songName(existing))}</strong>
      <small>${listRefs(orderedRefs(existing))}</small>
      <small>${existing.urls.map(u=>esc(platform(u).service || new URL(u).hostname)).join(" · ")}</small></div>` :
      `${locked?`<small>${t("sharedNotice")}</small>`:""}${field("title")}
      <div class="artists">
        ${field("singer")}
        ${field("composer")}
        ${locked?"":`<label class="same-artist"><input type="checkbox" name="sameArtist">${t("sameArtist")}</label>`}
      </div>`}
    <div class="url-group">
      ${extending ? "" : `<label>${t("url")} ${optional}<input type="url" name="url" maxlength="2048" placeholder="https://…" dir="ltr"
        value="${esc(existing?.song_url || draft?.url)}" ${locked?"readonly":""}></label>
      ${editing?"":`<small>${t("linkHelp")}</small>`}`}
      <div id="extraUrls"></div>
      <button type="button" class="link" id="newUrl">${icon("plus",16)}${t("moreLinks")}</button>
    </div>
    <div id="entries"></div>
    <button type="button" class="link" id="newRef">${icon("plus",17)}${t("addVerse")}</button>
    <div class="message" role="alert"></div>
    <div class="form-send"><button class="primary" type="submit">${icon(editing?"check":"plus",19)}${t(editing?"save":staff()?"publish":extending?"submitExtra":"submit")}</button></div>
    ${staff()?"":`<small>${t("explain")}</small>`}
  </form>`);
  const form=$("#submitSong"), fields=form.elements, entries=$("#entries");
  const message=form.querySelector(".message"), submit=form.querySelector("[type=submit]");
  if (!extending) {
    setupNames(form,t,draft?.sameArtist);
    setupArtists(form,library.songs);
  }
  let busy=false;
  const hasReference=g=>g.querySelector(".portion-pick").value || g.querySelector(".ref").value.trim() ||
    otherBook(g.querySelector(".book-pick").value);
  const update=(changed)=>{
    $("#newUrl").hidden=$("#extraUrls").children.length>=(editing?64:8);
    $("#newRef").hidden=entries.children.length>=(editing?120:40);
    for (const group of entries.children) {
      const portion=group.querySelector(".portion-pick");
      const bookInput=group.querySelector(".book-pick");
      const input=group.querySelector(".ref");
      const hint=group.querySelector(".hint");
      const kind=group.querySelector("input:checked");
      const value=input.value.trim();
      input.setCustomValidity("");
      bookInput.setCustomValidity("");
      if (changed===portion) {
        group.manual=portion.value;
        bookInput.value=lookup(portion.value)?.book || "";
      }
      if (changed===bookInput) {
        group.manual="";
        portion.value="";
        group.querySelector('[value="parasha"]').checked=true;
      }
      const other=otherBook(bookInput.value);
      const haft=!other && portion.value && kind.value==="haftarah" && changed!==bookInput;
      const selectedBook=library.portions.find(p=>p.book===bookInput.value);
      const torah=!other && !haft;
      const predicted=torah && selectedBook && value ?
        previewPortions(library.portions,selectedBook,value,library.torahCounts) : [];
      if (torah) {
        portion.value=value ? predicted[0]?.id || "" : group.manual;
      }
      const p=lookup(portion.value);
      const range=haft ? p.haftarot.diaspora[0].name : p?.start || "1:1";
      group.querySelector(".book-field").hidden=!!haft;
      group.querySelector(".portion-field").hidden=!!other;
      // Preserve historical chapter-only entries on metadata-only edits.
      const original=group.origin?.original;
      const unchanged=original && sourceId(original)===bookInput.value && (original.verse_ref || "")===value;
      input.required=!!other && !unchanged;
      group.querySelector(".ref-details label>small").hidden=input.required;
      group.querySelector(".switch").hidden=!p;
      group.querySelector(".selectors").classList.toggle("single",!torah);
      portion.options[0].textContent=selectedBook ? t("automatic") : t("unassigned");
      input.placeholder=t("range",range.match(/\d+:\d+/)?.[0] || "1:1");
      const freeRefs=other ? tanachReferences(other,value) : [];
      const matches=freeRefs.length ? haftarahPortions(library.portions,freeRefs) : [];
      const related=matches.length ? "<br>"+esc(t("haft"))+" · "+matches.map(p=>esc(name(p))).join(", ") : "";
      if (other && value && !freeRefs.length && !unchanged) input.setCustomValidity(t("invalidTanach"));
      hint.classList.toggle("matched",!!(predicted.length || freeRefs.length));
      hint.innerHTML=other ? (freeRefs.length ? icon("check",15)+"<span>"+reference({book:other.title_en,numbers:freeRefs.map(r=>r.numbers).join(", ")})+related+"</span>" :
        esc(t("tanachHint"))) : haft ? esc(range.replace(p.haftBook,book(p.haftBook))) :
        predicted.length ? icon("check",15)+esc(t("appears",predicted.map(name).join(" · "))) :
        !selectedBook && value ? esc(t("chooseBook")) :
        p ? reference(readingRange([p])) : esc(t("autoHint"));
    }
    submit.disabled=busy || (!!extending && ![...entries.children].some(hasReference) && !$("#extraUrls").children.length);
  };
  const removeBtn=`<button type="button" class="discard" aria-label="${t("remove")}">${icon("close",18)}</button>`;
  let index=0;
  function addEntry(id,kind="parasha",value="",origin=null,focus=false) {
    const idx=index++;
    const group=document.createElement("div");
    group.className="entry";
    group.origin=origin;
    group.manual=lookup(id)?.id || "";
    const removable=idx || extending || editing;
    group.innerHTML=`<div class="selectors">
      <label class="book-field">${t("book")}<select class="book-pick" name="book${idx||""}">${bookOptions(id)}</select></label>
      <label class="portion-field">${t("portion")}<select class="portion-pick" name="portion${idx||""}" id="part${idx}">${portionOptions(id)}</select></label>
      ${removable?removeBtn:""}</div>
      <div class="ref-details"><div class="switch">
        ${["parasha","haftarah"].map(k=>`<label><input type="radio" name="kind${idx||""}" value="${k}" ${(kind==="haftarah"?"haftarah":"parasha")===k?"checked":""}>${t(k==="parasha"?"portion":"haft")}</label>`).join("")}
      </div>
      <label>${t("ref")} ${optional}
        <input class="ref" name="ref${idx||""}" maxlength="${editing?500:240}" dir="ltr" aria-describedby="hint${idx}" value="${esc(value)}"></label>
      <small class="hint" id="hint${idx}" aria-live="polite"></small>
      ${!idx?`<small>${t("citeHelp")}</small>`:""}</div>`;
    entries.append(group);
    if (removable) group.querySelector(".discard").onclick=()=>{group.remove();update();};
    if (focus) group.querySelector(".ref").focus();
    return group;
  }
  function addUrl(value="") {
    const line=document.createElement("div");
    line.innerHTML=`<input type="url" maxlength="2048" dir="ltr" value="${esc(value)}" placeholder="https://…" aria-label="${t("url")}">${removeBtn}`;
    $("#extraUrls").append(line);
    line.querySelector(".discard").onclick=()=>{line.remove();update();};
    if (!value) line.querySelector("input").focus();
  }
  if (editing) {
    for (const url of existing.urls) if (url!==existing.song_url) addUrl(url);
    for (const sub of existing.submissions) for (const [position,r] of sub.references.entries()) {
      if (r.parasha_id==="unassigned") continue;
      const selected=sourceId(r);
      addEntry(selected,r.target_kind,r.verse_ref,{id:sub.id,position,original:r,selected});
    }
    if (!entries.children.length) addEntry("");
  } else if (draft) {
    for (const url of draft.urls) addUrl(url);
    for (const r of draft.references) {
      const group=addEntry(r.portion || r.book,r.kind,r.verse);
      group.querySelector(".book-pick").value=r.book;
    }
    if (!entries.children.length) addEntry("");
    fields.title.focus();
  } else if (!extending) addEntry(["detail","home"].includes(page)?selected[0].id:"");
  update();
  $("#newRef").onclick=()=>{
    const prev=entries.lastElementChild;
    const from=sourceId(initial);
    const defaultBook=lookup(from)?.book || otherBook(from)?.id || (["detail","home"].includes(page)?selected[0].book:"");
    const chosen=prev?.querySelector(".book-pick").value ?? defaultBook;
    const group=addEntry("","parasha","",null,true);
    group.querySelector(".book-pick").value=chosen;
    update();
  };
  $("#newUrl").onclick=()=>{addUrl();update();};
  form.oninput=e=>{message.textContent="";update(e.target);};
  if (!existing) trackDraft(form,draft,()=>{addSong();$("#submitSong [name=title]").focus();});
  form.onsubmit=async e=>{
    e.preventDefault();
    if (busy) return;
    const song={...(extending ? {title:existing.song_title} : readNames(form)),
      external_url:fields.url?.value.trim() || null,
      urls:[...form.querySelectorAll("#extraUrls input")].map(el=>el.value.trim()).filter(Boolean)};
    const active=[...entries.children].filter(hasReference);
    for (const group of active) {
      const bookInput=group.querySelector(".book-pick");
      if (!group.querySelector(".portion-pick").value && !bookInput.value) {
        bookInput.setCustomValidity(t("chooseBook"));
        bookInput.reportValidity();
        return;
      }
    }
    const references=active.map(group=>{
      const key=group.querySelector(".portion-pick").value, origin=group.origin;
      const verse_ref=group.querySelector(".ref").value.trim() || null;
      const bookId=group.querySelector(".book-pick").value;
      const other=otherBook(bookId);
      const legacy=origin?.original.target_kind==="tehilim" && origin.selected===bookId && verse_ref===origin.original.verse_ref;
      return {id:origin?.id,position:origin?.position,verse_ref,
        book_id:group.querySelector(".book-field").hidden ? undefined : bookId,
        parasha_id:legacy?origin.original.parasha_id:other?other.id:key || undefined,
        target_kind:legacy?"tehilim":other?"tanach":group.querySelector("input:checked").value};
    });
    busy=true;
    submit.disabled=true;
    message.textContent="";
    try {
      if (editing) {
        await api("/api/admin/links/"+existing.id,{song,references,pending,revision:existing.revision},"PUT");
        if (form.isConnected) dialog.close();
        await refreshAdmin();
        toast(t("saved"));
        return;
      }
      const response=await api("/api/links",{song,references,existing_link_id:existing?.id});
      if (!existing) clearDraft();
      if (form.isConnected && dialog.open) modal(t("thanks"),`<p>${t(response.status==="approved"?"published":"thanksText")}</p>
        <button class="primary" data-action="close">${t("close")}</button>`);
      if (response.status==="approved") await refreshAdmin();
    } catch(err) {
      const key={"invalid-reference":"invalidRef","duplicate":"duplicate","existing-names":"existingNames","conflicting-songs":"conflict","too-many-references":"tooMany",
        "missing-song":"stale","stale-song":"stale","shared-song":"sharedNotice"}[err.message];
      const field=active[err.index]?.querySelector(".ref");
      const text=t(key || (err.status===429?"wait":err.status===400?"invalid":"error"));
      if (field) {
        field.focus();
        field.setCustomValidity(text);
        field.reportValidity();
      } else message.textContent=text;
    } finally {busy=false;submit.disabled=false;}
  };
}

function listRefs(refs) {
  return refs.map(r=>{
    const label=lookup(r.parasha_id)?name(lookup(r.parasha_id)):r.parasha_id==="unassigned"?t("unassigned"):
      book(otherBook(sourceId(r))?.title_en || r.parasha_id);
    const source=r.haftIds?.length ? [t("haft"),r.haftIds.map(lookup).filter(Boolean).map(name).join(", "),
      r.target_kind==="tanach"?label:""] : [label,r.target_kind==="haftarah"?t("haft"):""];
    return [...source,r.verse_ref].filter(Boolean).map(esc).join(" · ");
  }).join("<br>");
}

const nameOrBook=id=>lookup(id)?name(lookup(id)):otherBook(id)?book(otherBook(id).title_en):id;
let pending=[],markQueue=[];
async function refreshAdmin() {
  const query=$("#query")?.value;
  const limit=listLimit;
  await init();
  if (query!=null && $("#query")) {
    $("#query").value=query || "";
    listLimit=limit;
    results();
  }
}

function updateMarkQueue() {
  const jump=$('a[href="#markQueue"]');
  if (!jump) return;
  const ids=new Set(markQueue.map(m=>m.id));
  for (const row of main.querySelectorAll(".mark-row")) {
    if (!ids.has(row.querySelector("button").dataset.id)) row.remove();
  }
  if (!ids.size) {
    jump.remove();
    $("#markQueue").remove();
  } else {
    const label=t("marks")+" ("+ids.size+")";
    jump.innerHTML=label+" "+icon("down",15);
    $("#markQueue").textContent=label;
  }
}

function mailStatus(row) {
  const label={sent:"mailSent",failed:"mailFailed",sending:"mailSending",queued:"mailQueued"}[row.state];
  return `<span class="${row.state==="sent"?"":"mail-warning"}">${t(label)}${row.failure?" · "+esc(row.failure):""}</span>`;
}

async function showAdmin() {
  main.innerHTML = loading;
  if (!staff()) {
    main.innerHTML = `<form id="login"><h2>${t("review")}</h2>
      <label>${t("password")}<input name="token" type="password" autocomplete="current-password" required></label>
      <label class="remember"><input name="remember" type="checkbox" checked>${t("remember")}</label>
      <div role="alert"></div><button class="primary">${t("login")}</button></form>`;
    $("#login").onsubmit = async e => {
      e.preventDefault();
      try {
        await api("/api/admin/login",{token:e.target.elements.token.value,remember:e.target.elements.remember.checked});
        await init();
      } catch { toast(t("failedLogin")); }
    };
    return;
  }
  const catalogueSearch=`<h3 id="allSongs">${t("all")}</h3><input id="query" type="search" placeholder="${t("searchHint")}"><div id="results"></div>`;
  if (editor) {
    pending=[];markQueue=[];
    main.innerHTML=`<div class="heading"><h2>${t("editorArea")}</h2><button class="link" data-action="logout">${t("logout")}</button></div>
      <p class="editor-note">${t("editorNote")}</p>${catalogueSearch}`;
    $("#query").oninput=results;
    results();
    return;
  }
  const [songs,marks,archive,mail,editors]=await Promise.all([api("/api/admin/links/pending"),api("/api/admin/marks"),api("/api/admin/archive"),api("/api/admin/reports?overview=1"),api("/api/admin/editors")]);
  const inbox=mail.reports || mail, smtp=mail.smtp;
  pending=songs;
  markQueue=marks;
  main.innerHTML = `<div class="heading"><h2>${t("review")}</h2><button class="link" data-action="logout">${t("logout")}</button></div>
    <div class="admin-jump"><a class="link" href="#pending">${t("pending")} (${pending.length}) ${icon("down",15)}</a>
      ${markQueue.length?`<a class="link" href="#markQueue">${t("marks")} (${markQueue.length}) ${icon("down",15)}</a>`:""}
      <a class="link" href="#allSongs">${t("all")} (${library.songs.length}) ${icon("down",15)}</a></div>
    <details class="admin-fold" id="inbox">
      <summary>${t("inbox")} (${inbox.length})${inbox.some(r=>r.state!=="sent")?` · <span class="mail-warning">${t("mailPending")}</span>`:""}</summary>
      <small>${t("reportStorage")}</small>
      ${smtp?`<small class="smtp-check">${t("smtpCheck")} · ${esc(smtp==="verified"?t("smtpOk"):smtp)}
        ${["smtp-525","smtp-535","smtp-EAUTH"].includes(smtp)?`<br>${t(smtp==="smtp-525"?"smtpIp":"smtpAuth")}`:""}
      </small>`:""}
      ${inbox.map(row=>`<section class="inbox-item">
        <strong>${esc(new Date(Number(row.created_ms)).toLocaleString(lang))}</strong>
        <p dir="auto">${esc(row.body)}</p>
        ${row.application?`<button class="link" data-applicant="${esc(row.ticket)}">${t("grantEditor")}</button>`:""}
        <div class="mail-status">${mailStatus(row)}</div>
        ${["failed","queued"].includes(row.state)?`<button class="link" data-action="retryReport" data-id="${esc(row.ticket)}">${t("retryMail")}</button>`:""}
      </section>`).join("")}
    </details>
    ${ownerTools(t,editors)}
    <section id="statistics"></section>
    <h3 id="pending">${t("pending")} (${pending.length})</h3>
    ${pending.map(s=>`<article class="review" data-id="${s.id}">
      <strong>${reviewNames(s,"title")}</strong>${credits(s,true)}<p>${listRefs(s.references)}</p>
      ${s.urls.map(u=>platformAnchor(null,u)).join("")}
      <div class="actions"><button class="primary" data-action="approve">${t("approve")}</button>
      <button class="link" data-action="editPending">${t("edit")}</button>
      <button class="danger" data-action="reject">${t("reject")}</button></div></article>`).join("")}
    ${markQueue.length?`<h3 id="markQueue">${t("marks")} (${markQueue.length})</h3>
      ${markQueue.map(m=>`<article class="review mark-row">
        <div><strong dir="auto">${esc(songName(m))}</strong><div>${reference(m.source)} · ${languages[m.language]}</div></div>
        <button class="link" data-action="reviewMark" data-id="${m.id}">${t("reviewMarks")}</button>
      </article>`).join("")}`:""}
    <details class="admin-fold" id="archive">
      <summary>${t("archive")} (${archive.length})</summary>
      ${archive.map(item=>`<div class="archive-row">
        <div><strong dir="auto">${esc(songName(item))}</strong>
        <small>${esc(songName(item,"singer"))} ${item.link_id ? t("submission")+" · "+[nameOrBook(item.parasha_id),item.verse_ref].filter(Boolean).map(esc).join(" · ") : t("wholeSong")}</small></div>
        <div class="archive-actions">${item.link_id?"":`<button class="danger" data-purge="${esc(item.song_id)}">${t("purge")}</button>`}
        <button class="link" data-action="restore" data-kind="${item.link_id?"links":"songs"}" data-id="${esc(item.link_id || item.song_id)}">${t("restore")}</button></div>
      </div>`).join("")}
    </details>
    ${catalogueSearch}`;
  setupOwnerTools({t,library,inbox,archive,modal,dialog,refresh:refreshAdmin,toast,options:portionOptions,first:current[0].id});
  showStatistics($("#statistics"),lang,t);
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
    admin=library.isAdmin===true;
    editor=library.isEditor===true;
    passageCache.clear();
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
      case "about": about(); break;
      case "apply": reportProblem(false,true); break;
      case "note": reportProblem(true); break;
      case "report": reportProblem(); break;
      case "toggle": setOpen(article,article.querySelector(".passage").hidden); break;
      case "listen": await choosePlatform(findSong(article)); break;
      case "extend": addSong(findSong(article)); break;
      case "edit": addSong(findSong(article),true); break;
      case "editPending": addSong(pending.find(s=>s.id===Number(id)),true,true); break;
      case "mark": {
        const el=btn.closest(".verse-text");
        const song=findSong(article);
        const ref=song.references.find(r=>r.id===+el.dataset.link && r.position===+el.dataset.position);
        editMarks({el,title:songName(song),citation:reference(ref.source),lang,admin,t,dialog,modal,
          done:async published=>{
            if (published) {
              passageCache.clear();
              await loadVerse(el);
              if (markQueue.length) {
                markQueue=await api("/api/admin/marks");
                updateMarkQueue();
              }
            }
            toast(t(published?"saved":"marksSent"));
          }});
        break;
      }
      case "reviewMark": {
        const item=markQueue.find(m=>m.id===btn.dataset.id);
        await reviewMarks({item:{...item,title:songName(item)},t,dialog,modal,citation:reference(item.source),done:async approved=>{
          markQueue=markQueue.filter(m=>m.id!==item.id);
          updateMarkQueue();
          const verse=main.querySelector(`.verse-text[data-link="${item.link}"][data-position="${item.position}"]`);
          if (approved) passageCache.clear();
          if (approved && verse) await loadVerse(verse);
        }});
        break;
      }
      case "retryVerse": await loadVerse(btn.closest(".verse-text")); break;
      case "more": listLimit+=12; results(); break;
      case "retry": main.innerHTML=loading; await init(); break;
      case "approve": case "reject":
        btn.disabled=true;
        await api(`/api/admin/links/${id}/${action}`,{});
        await refreshAdmin(); break;
      case "remove": {
        const song=findSong(article);
        modal(t("hide"),`<p><strong dir="auto">${esc(songName(song))}</strong></p>
          <p>${t("hideNote")}</p>
          <button class="primary" data-action="hideSong" data-id="${esc(song.song_id)}">${t("hideSong")}</button>
          ${song.submissions.length>1?`<h4>${t("removeGroup")}</h4>${song.submissions.map(group=>
            `<button class="remove-entry" data-action="removeEntry" data-id="${group.id}">${listRefs(group.references)}<br>${group.urls.map(url=>esc(platform(url).service || new URL(url).hostname)).join(" · ")}</button>`).join("")}`:""}`);
        break;
      }
      case "hideSong": case "removeEntry":
        if (action==="removeEntry" && !confirm(t("removeConfirm"))) break;
        btn.disabled=true;
        await api("/api/"+(action==="hideSong"?"songs":"links")+"/"+btn.dataset.id,null,"DELETE");
        dialog.close();
        await refreshAdmin();
        toast(t("hidden"));
        break;
      case "retryReport": {
        btn.disabled=true;
        const result=await api("/api/admin/reports/"+btn.dataset.id+"/retry",{},"POST",55000);
        btn.closest("section").querySelector(".mail-status").innerHTML=mailStatus(result);
        btn.hidden=result.state==="sent";
        btn.disabled=false;
        const warning=$("#inbox summary .mail-warning");
        if (warning && !$("#inbox .mail-status .mail-warning")) warning.parentElement.textContent=t("inbox")+" ("+document.querySelectorAll(".inbox-item").length+")";
        break;
      }
      case "restore":
        btn.disabled=true;
        await api(`/api/admin/archive/${btn.dataset.kind}/${btn.dataset.id}/restore`,{});
        await refreshAdmin();
        if ($("#archive")) $("#archive").open=true;
        toast(t("restored"));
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
// Another tab may have signed in or out while this page was in the background.
window.addEventListener("focus",async()=>{
  if (!library || dialog.open) return;
  try {
    const session=await api("/api/session");
    if (session.isAdmin!==admin || session.isEditor!==editor) await init();
  } catch { /* The server still verifies every write. */ }
});
window.addEventListener("popstate",()=>{ dialog.close(); render(); });
init();
