import {api,escape as esc,icon} from "./ui.js";
import {playlistUrl,services} from "./playlists.js";

const providers=Object.entries(services);

export function playlistLinks(selected,items,t,name) {
  return selected.map(p=>{
    const stored=items?.find(r=>r.portion===p.id);
    if (!stored) return "";
    const links=providers.map(([key,label])=>{
      const url=playlistUrl(key,stored[key]);
      return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon(key==="apple"?"music":label,18)}${label}${icon("external",13)}</a>` : "";
    }).join("");
    if (!links) return "";
    return `<div class="playlist-links"><strong>${t("playlist")}${selected.length>1?" · "+esc(name(p)):""}</strong>${links}</div>`;
  }).join("");
}

export function ownerTools(t,editors) {
  return `<details class="admin-fold" id="editors">
    <summary>${t("editors")} (${editors.length})</summary>
    <small>${t("editorRights")}</small>
    ${editors.map(e=>`<div class="archive-row"><div><strong dir="auto">${esc(e.name)}</strong>
      <small dir="ltr">${esc(e.email)}</small></div>
      <button class="danger" data-revoke="${esc(e.id)}">${t("revoke")}</button></div>`).join("")}
    <button class="link" id="newEditor">${icon("plus",16)}${t("grantEditor")}</button>
  </details>
  <details class="admin-fold" id="playlists">
    <summary>${t("playlists")}</summary>
    <small>${t("playlistHelp")}</small>
    <form id="playlistForm">
      <label>${t("portion")}<select name="portion" required></select></label>
      ${providers.map(([key,label])=>`<label>${label}<input dir="ltr" name="${key}" type="url" maxlength="2048" placeholder="https://…"></label>`).join("")}
      <div class="message" role="alert"></div>
      <button type="submit" class="primary">${t("save")}</button>
    </form>
  </details>`;
}

export function setupOwnerTools({t,library,inbox,archive,modal,dialog,refresh,toast,options,first}) {
  const form=document.querySelector("#playlistForm");
  const portions=form.elements.portion;
  portions.innerHTML=options(first);
  portions.options[0].remove();
  const fill=()=>{
    const item=library.playlists.find(r=>r.portion===portions.value);
    for (const [key] of providers) {
      form.elements[key].value=item?.[key] || "";
      form.elements[key].setCustomValidity("");
    }
    form.querySelector(".message").textContent="";
  };
  fill();
  portions.onchange=fill;
  form.oninput=e=>e.target.setCustomValidity("");
  form.onsubmit=async event=>{
    event.preventDefault();
    const id=portions.value, data={};
    for (const [key] of providers) {
      const input=form.elements[key];
      const value=input.value.trim();
      data[key]=playlistUrl(key,value);
      if (value && !data[key]) {
        input.setCustomValidity(t("playlistInvalid",services[key]));
        input.reportValidity();
        return;
      }
    }
    const button=form.querySelector("button");
    button.disabled=portions.disabled=true;
    try {
      const saved=await api("/api/admin/playlists/"+id,data,"PUT");
      library.playlists=library.playlists.filter(row=>row.portion!==id).concat(saved);
      fill();
      toast(t("saved"));
    } catch {form.querySelector(".message").textContent=t("error");}
    finally {button.disabled=portions.disabled=false;}
  };

  function grant(person={}) {
    modal(t("grantEditor"),`<form id="grantEditor">
      <small>${t("grantHelp")}</small>
      <label>${t("personName")}<input name="person" required dir="auto" maxlength="100" value="${esc(person.name)}"></label>
      <label>${t("email")}<input name="email" required dir="ltr" type="email" maxlength="254" value="${esc(person.email)}"></label>
      <div class="message" role="alert"></div><button class="primary">${t("grantEditor")}</button>
    </form>`);
    const entry=dialog.querySelector("form");
    entry.onsubmit=async event=>{
      event.preventDefault();
      const submit=entry.querySelector("button");
      submit.disabled=true;
      const name=entry.elements.person.value,email=entry.elements.email.value;
      try {
        const {password}=await api("/api/admin/editors",{name,email});
        modal(t("accessReady"),`<p>${esc(t("passwordHint",name))}</p>
          <label>${t("password")}<input id="generated" dir="ltr" readonly value="${esc(password)}"></label>
          <button class="link" id="copyPassword">${t("copyPassword")}</button>`);
        const generated=dialog.querySelector("#generated");
        dialog.querySelector("#copyPassword").onclick=async()=>{
          generated.select();
          try {await navigator.clipboard.writeText(password); toast(t("passwordCopied"));} catch {generated.focus();}
        };
        dialog.addEventListener("close",()=>{if(generated.isConnected) dialog.replaceChildren();},{once:true});
        await refresh();
        document.querySelector("#editors").open=true;
      } catch(e) {
        entry.querySelector(".message").textContent=t(e.status===409?"editorExists":e.status===400?"applicationInvalid":"error");
        submit.disabled=false;
      }
    };
  }
  document.querySelector("#newEditor").onclick=()=>grant();
  for (const button of document.querySelectorAll("[data-applicant]")) button.onclick=()=>{
    const row=inbox.find(r=>r.ticket===button.dataset.applicant);
    grant(JSON.parse(row.application));
  };
  for (const button of document.querySelectorAll("[data-revoke]")) button.onclick=async()=>{
    if (!confirm(t("revokeConfirm"))) return;
    button.disabled=true;
    try {
      await api("/api/admin/editors/"+button.dataset.revoke,null,"DELETE");
      await refresh();
      document.querySelector("#editors").open=true;
    } catch {button.disabled=false;toast(t("error"));}
  };
  for(const button of document.querySelectorAll("[data-purge]")) button.onclick=()=>{
    const item=archive.find(row=>!row.link_id && row.song_id===button.dataset.purge);
    modal(t("purge"),`<p><strong dir="auto">${esc(item.title)}</strong></p><p>${t("purgeConfirm")}</p>
      <div class="message" role="alert"></div><div class="confirm-actions">
        <button class="link" data-action="close">${t("cancel")}</button>
        <button type="button" class="danger" id="purgeSong">${t("purge")}</button>
      </div>`);
    const submit=dialog.querySelector("#purgeSong");
    submit.onclick=async()=>{
      submit.disabled=true;
      try {
        await api("/api/admin/archive/songs/"+item.song_id,{archived_at:item.archived_at},"DELETE");
        dialog.close();
        await refresh();
        document.querySelector("#archive").open=true;
        toast(t("deleted"));
      } catch(e) {
        dialog.querySelector(".message").textContent=t(e.status===409?"stale":"error");
        submit.disabled=false;
      }
    };
  };
}
