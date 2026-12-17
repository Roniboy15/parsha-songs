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
const selectedSongs = () => library.songs.filter(s => selected.some(p => p.id === s.parasha_id) && s.target_kind !== "tanach");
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

function songCard(row, open = false, context = false) {
  const m = media(row.song_url), p = lookup(row.parasha_id);
  const title = esc(row.song_title), source = row.source;
  const label = m.service ? t("via", m.service) : t("listen");
  const subtitle = [context && p ? `<a href="${portionUrl(p)}" data-nav>${name(p)}</a>` : "",
    row.target_kind === "haftarah" ? t("haft") : "",
    source?.numbers ? reference(source) : esc(row.verse_ref)].filter(Boolean).join(' <i>·</i> ');
  return `<article class="song" data-id="${row.id}">
    <div class="song-top">
      ${m.href?`<a href="${m.href}" target="_blank" rel="noopener noreferrer" aria-label="${label} – ${title}">${cover(m)}</a>`:cover(m)}
      <div class="song-text"><h3><button dir="auto" data-action="toggle">${title}</button></h3>
        ${subtitle?`<div class="reference">${icon("book",16)}<span>${subtitle}</span></div>`:""}</div>
      ${m.href ? `<a class="listen" target="_blank" rel="noopener noreferrer" href="${m.href}" aria-label="${label}">
        ${icon(m.service || "play",20)}<span>${label}</span>${icon("external",15)}</a>` : ""}
      ${admin ? `<button class="danger" data-action="remove">${t("remove")}</button>` : ""}
      <button class="toggle" data-action="toggle" aria-label="${t("verses")} · ${title}" aria-expanded="${open}" aria-controls="v${row.id}">${icon("down",21)}</button>
    </div>
    <div class="passage" id="v${row.id}" ${open?"":"hidden"}></div>
  </article>`;
}

async function loadPassage(el) {
  const id = Number(el.closest("article").dataset.id);
  const row = library.songs.find(s => s.id === id);
  if (el.innerHTML) return;
  if (!row?.source.ref) {
    el.innerHTML = `<p class="notice">${esc(row?.verse_ref) || t("missing")}</p>`;
    return;
  }
  el.innerHTML = loading;
  try {
    const result = await api(`/api/passage/${id}?lang=${lang}`);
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
  const article = wanted && rows.some(r=>r.id===wanted) && $(`article[data-id="${wanted}"]`);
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
    <h1>${t(page)}</h1>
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
    const rows = library.songs.filter(s => includes(s.song_title,s.hebrew,...names(lookup(s.parasha_id)),s.verse_ref,
      s.source.book+" "+s.source.numbers,book(s.source.book)+" "+s.source.numbers,library.books[s.source.book]+" "+s.source.numbers));
    html = rows.slice(0,listLimit).map(s=>songCard(s,false,true)).join("");
    if (rows.length > listLimit) html += `<button class="another" data-action="more">${t("more")} ${icon("down")}</button>`;
  } else {
    const groups = new Map();
    for (const p of library.portions) {
      const n = library.songs.filter(s=>s.parasha_id===p.id && s.target_kind!=="tanach").length;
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
function addSong() {
  const optional = `<small>(${t("optional")})</small>`;
  modal(t("add"),`<form id="submitSong">
    <label>${t("title")}<input name="title" maxlength="200" required autofocus dir="auto"></label>
    <label>${t("url")} ${optional}<input type="url" name="url" maxlength="2048" placeholder="https://…" dir="ltr"></label>
    <label>${t("portion")}<select name="portion">${library.portions.map(p=>`<option value="${p.id}" ${p===selected[0]?"selected":""}>${name(p)}${lang==="he"?"":" · "+p.name_he}</option>`).join("")}</select></label>
    <div class="switch">
      <label><input type="radio" name="kind" value="parasha" checked>${t("portion")}</label>
      <label><input type="radio" name="kind" value="haftarah">${t("haft")}</label>
    </div>
    <label>${t("ref")} ${optional}<input name="ref" maxlength="60" dir="ltr" aria-describedby="refHint"></label>
    <small id="refHint"></small>
    <div class="message" role="alert"></div>
    <button class="primary" type="submit">${icon("plus",19)}${t("submit")}</button>
    ${admin?"":`<small>${t("explain")}</small>`}
  </form>`);
  const form = $("#submitSong"), fields = form.elements;
  const hint = () => {
    const p=lookup(fields.portion.value);
    const haft = fields.kind.value==="haftarah";
    const r = haft ? p.haftarot.diaspora[0].name : p.start;
    fields.ref.placeholder = t("range",r.match(/\d+:\d+/)?.[0] || "1:1");
    $("#refHint").innerHTML = haft ? esc(r.replace(p.haftBook,book(p.haftBook))) : reference(readingRange([p]));
  };
  hint();
  form.onchange = hint;
  form.onsubmit = async e => {
    e.preventDefault();
    const p = lookup(fields.portion.value);
    const song = { title:fields.title.value.trim(), external_url:fields.url.value.trim() || null };
    const kind = fields.kind.value;
    const message = form.querySelector(".message");
    if (!song.title || (song.external_url && !/^https?:\/\//i.test(song.external_url))) {
      message.textContent=t("invalid"); return;
    }
    const verse_ref = fields.ref.value.trim() || null;
    if (library.songs.some(s=>s.parasha_id===p.id && s.target_kind===kind && norm(s.song_title)===norm(song.title) &&
      s.song_url===song.external_url && norm(s.verse_ref)===norm(verse_ref))) {
      message.textContent=t("duplicate"); return;
    }
    const submit = form.querySelector("button");
    submit.disabled = true;
    try {
      const response = await api("/api/links", {
        parasha_id:p.id, target_kind:kind, target_id:kind==="haftarah" ? p.haftarot.diaspora[0].id : null, song, verse_ref
      });
      if (form.isConnected && dialog.open) modal(t("thanks"),`<p>${t(response.status==="approved"?"published":"thanksText")}</p>
        <button class="primary" data-action="close">${t("close")}</button>`);
      if (response.status==="approved") await init();
    } catch (err) {
      message.textContent=t(err.status===429?"wait":err.message==="invalid-reference"?"invalidRef":err.status===400?"invalid":"error");
    } finally { submit.disabled=false; }
  };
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
      <strong>${esc(s.song_title)}</strong> · ${esc(s.parasha_id)} · ${esc(s.target_kind)} · ${esc(s.verse_ref)}
      ${media(s.song_url).href ? `<a href="${media(s.song_url).href}" class="link" rel="noreferrer" target="_blank">${t("listen")}</a>` : ""}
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
      case "retryVerse": {
        const el=btn.closest(".passage");
        el.innerHTML="";
        await loadPassage(el);
        break;
      }
      case "more": listLimit+=12; results(); break;
      case "retry": main.innerHTML=loading; await init(); break;
      case "approve": case "reject":
        btn.disabled=true;
        await api(`/api/admin/links/${id}/${action}`,{});
        await init(); break;
      case "remove":
        if (confirm(t("removeConfirm"))) {
          await api("/api/links/"+id,null,"DELETE");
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
