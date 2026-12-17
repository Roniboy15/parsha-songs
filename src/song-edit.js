import {catalogue,normalizeReferences,unassigned} from "./catalog.js";
import {parseReference} from "./readings.js";
import {uniqueUrls,platform} from "../public/platforms.js";
import tanach from "./data/tanachFallback.js";

function editedReferences(row,previous) {
  // Metadata-only edits preserve original Hebrew quotations, legacy book ids and customs.
  if (previous && row.parasha_id===previous.parasha_id && row.target_kind===previous.target_kind &&
      (row.verse_ref||"")===(previous.verse_ref||"")) return [previous];
  if (row.target_kind==="tanach" || row.target_kind==="tehilim") {
    const book=tanach.find(b=>b.id===row.parasha_id);
    const ref=book && parseReference(row.verse_ref,book.title_en);
    if (!ref || ref.book!==book.title_en || ref.lastChapter>book.chapters) return null;
    return [{parasha_id:book.id,target_kind:"tanach",target_id:book.id+":"+ref.chapter,verse_ref:ref.numbers}];
  }
  const result=normalizeReferences({references:[row]});
  return Array.isArray(result) ? result : null;
}

// Build a validated set of updates while holding the song and its submissions locked.
export function editPlan(rows,body) {
  if (!rows.length) return {error:"missing-song"};
  const [current]=catalogue(rows);
  if (current.revision!==body.revision) return {error:"stale-song"};
  const {title,singer,composer,external_url,urls}=body.song;
  const links=uniqueUrls([external_url,...urls]);
  const primary=body.pending && rows[0].shared && !external_url ? null : links.shift() || null;
  const fields=[title,singer||null,composer||null,primary];
  if (body.pending && rows[0].shared &&
    fields.some((val,i)=>val!==[current.song_title,current.singer||null,current.composer||null,current.song_url||null][i])) {
    return {error:"shared-song"};
  }
  const groups=new Map(current.submissions.map(group=>[group.id,{...group,updated:[],extras:[]}]));
  const first=current.submissions[0].id;
  const seen=new Set();
  for (const [index,row] of body.references.entries()) {
    const group=groups.get(row.id || first);
    if (!group) return {error:"invalid-reference",index};
    const previous=row.id ? group.references[row.position] : null;
    const entries=editedReferences(row,previous);
    if (!entries) return {error:"invalid-reference",index};
    for (const entry of entries) {
      const key=JSON.stringify([entry.parasha_id,entry.target_kind,entry.target_id,entry.verse_ref]);
      // Keep unchanged link-only submissions independently removable.
      if (entry===previous || !seen.has(key)) group.updated.push(entry);
      seen.add(key);
      if (seen.size>120) return {error:"too-many-references",index};
    }
  }
  if (!seen.size) groups.get(first).updated.push(unassigned());
  const active=[...groups.values()].filter(g=>g.updated.length);
  for (const link of links) {
    const owner=active.find(g=>g.urls.some(old=>platform(old).key===platform(link).key));
    (owner || active[0]).extras.push(link);
  }
  const changes=[];
  if (!body.pending || !rows[0].shared) changes.push([
    "UPDATE songs SET title=?, singer=?, composer=?, external_url=? WHERE id=?",
    [...fields,current.song_id]
  ]);
  for (const group of groups.values()) {
    const [ref,...rest]=group.updated;
    if (!ref) {
      changes.push(["DELETE FROM links WHERE id=? AND song_id=?",[group.id,current.song_id]]);
      continue;
    }
    const extras=rest.length || group.extras.length ? JSON.stringify({references:rest,urls:group.extras}) : null;
    changes.push(["UPDATE links SET parasha_id=?,target_kind=?,target_id=?,verse_ref=?,extras=? WHERE id=? AND song_id=?",
      [ref.parasha_id,ref.target_kind,ref.target_id,ref.verse_ref,extras,group.id,current.song_id]]);
  }
  return {changes};
}
