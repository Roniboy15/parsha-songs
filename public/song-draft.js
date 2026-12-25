// One unfinished new song per browser. Edits, submitted songs, sign-ins and contact forms never use this key.
const key="parasha-songs:new-song:v1";
const fields=["title","title_alt","singer","singer_alt","composer","composer_alt","url"];
const bounded=(value,max)=>typeof value==="string" ? value.slice(0,max) : "";
const rows=(value,max)=>Array.isArray(value)?value.slice(0,max):[];

export function loadDraft() {
  try {
    const data=JSON.parse(localStorage.getItem(key));
    if (!data || typeof data!=="object" || !Array.isArray(data.references)) return null;
    return {
      ...Object.fromEntries(fields.map(k=>[k,bounded(data[k],k==="url"?2048:k.startsWith("title")?200:160)])),
      sameArtist:data.sameArtist===true,
      urls:rows(data.urls,8).map(v=>bounded(v,2048)),
      references:rows(data.references,40).map(r=>({
        book:bounded(r?.book,50),portion:bounded(r?.portion,50),
        kind:r?.kind==="haftarah"?"haftarah":"parasha",verse:bounded(r?.verse,240)
      }))
    };
  } catch {return null;}
}

export function clearDraft() {
  try {localStorage.removeItem(key);} catch { /* Storage can be unavailable in private browsing. */ }
}

export function trackDraft(form,restored,discard) {
  const notice=form.querySelector(".draft");
  notice.hidden=!restored;
  notice.querySelector("button").onclick=()=>{clearDraft();discard();};
  function save() {
    const values=Object.fromEntries(fields.map(k=>[k,form.elements[k].value]));
    values.sameArtist=form.elements.sameArtist.checked;
    values.urls=[...form.querySelectorAll("#extraUrls input")].map(el=>el.value);
    values.references=[...form.querySelectorAll(".entry")].map(group=>({
      book:group.querySelector(".book-pick").value,portion:group.manual,
      kind:group.querySelector("input:checked").value,verse:group.querySelector(".ref").value
    }));
    try {
      localStorage.setItem(key,JSON.stringify(values));
      notice.hidden=false;
    } catch {notice.hidden=true;}
  }
  form.addEventListener("input",save);
  form.addEventListener("change",save);
  form.addEventListener("click",event=>{
    if (event.target.closest(".discard,#newRef,#newUrl")) save();
  });
}
