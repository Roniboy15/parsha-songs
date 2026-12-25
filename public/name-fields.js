import {nameFields,writing} from "./song-names.js";
import {escape as esc,icon} from "./ui.js";

export function nameField(field,song,locked,t) {
  const title=field==="title";
  const value=title ? song?.song_title : song?.[field];
  const alt=field+"_alt";
  const attrs='maxlength="'+(title?200:160)+'"'+(locked?" readonly":"");
  return `<div class="name-field" data-field="${field}">
    <div class="artist-field">
      <label>${t(field)} ${title?"":`<small>(${t("optional")})</small>`}
        <input name="${field}" ${attrs} dir="auto" value="${esc(value)}" ${title?"required autofocus":""}>
      </label>
      <button type="button" class="add-name" aria-controls="${alt}" hidden>${icon("plus",15)}<span></span></button>
    </div>
    <div class="artist-field other-name" id="${alt}" hidden>
      <label><span></span><input name="${alt}" ${attrs} value="${esc(song?.[alt])}"></label>
      <button type="button" class="discard" hidden>${icon("close",16)}</button>
    </div>
  </div>`;
}

function setupPair(form,field,t) {
  const input=form.elements[field], other=form.elements[field+"_alt"];
  const root=input.closest(".name-field");
  const add=root.querySelector(".add-name");
  const extra=root.querySelector(".other-name");
  const remove=extra.querySelector(".discard");
  let opened=!!other.value;
  const update=()=>{
    const primary=input.value.trim();
    const hebrew=primary ? writing(primary)!=="he" : writing(other.value)==="he";
    const suffix=hebrew ? "He" : "En";
    const label=t(field+suffix);
    const action=t((field==="title"?"addTitle":"addName")+suffix);
    add.hidden=input.readOnly || !primary || opened;
    add.querySelector("span").textContent=action;
    add.setAttribute("aria-label",field==="title" ? action : action+" · "+t(field));
    extra.hidden=!opened;
    extra.querySelector("span").textContent=label;
    other.lang=hebrew?"he":"en";
    other.dir=hebrew?"rtl":"ltr";
    remove.hidden=other.readOnly;
    remove.setAttribute("aria-label",t("remove")+" · "+label);
    if (field==="title") input.required=!other.value.trim();
  };
  add.onclick=()=>{
    opened=true;
    update();
    other.focus();
  };
  remove.onclick=()=>{
    opened=false;
    other.value="";
    other.dispatchEvent(new Event("input",{bubbles:true}));
    input.focus();
  };
  input.addEventListener("input",update);
  other.addEventListener("input",update);
  update();
  return {
    read:()=>({primary:input.value,alt:other.value,opened}),
    set:(state,locked)=>{
      input.value=state.primary;
      other.value=state.alt;
      opened=state.opened;
      input.readOnly=other.readOnly=locked;
      update();
    }
  };
}

export function setupNames(form,t,savedSameArtist) {
  const {singer,sameArtist}=form.elements;
  const pairs=Object.fromEntries(nameFields.map(key=>[key,setupPair(form,key,t)]));
  if (!sameArtist) return;
  let previous=pairs.composer.read();
  const sync=()=>{
    if (sameArtist.checked) pairs.composer.set(pairs.singer.read(),true);
  };
  sameArtist.checked=savedSameArtist ?? (!!singer.value && singer.value===previous.primary && form.elements.singer_alt.value===previous.alt);
  sameArtist.onchange=()=>{
    if (sameArtist.checked) {
      previous=pairs.composer.read();
      sync();
      if (!singer.value) singer.focus();
    } else pairs.composer.set(previous,false);
  };
  singer.addEventListener("input",sync);
  form.elements.singer_alt.addEventListener("input",sync);
  sync();
}

export function readNames(form) {
  const names={};
  for (const field of nameFields) {
    const first=form.elements[field].value.trim();
    const second=form.elements[field+"_alt"].value.trim();
    // Keep the remaining spelling if the original was cleared while editing.
    names[field]=first || second || null;
    names[field+"_alt"]=first && second && first!==second ? second : null;
  }
  return names;
}
