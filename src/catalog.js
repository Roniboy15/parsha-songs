import {createHash} from "node:crypto";
import { portions, parseReference, sourceFor, validForPortion } from "./readings.js";
import { haftarahPortions, sectionsOf, splitInput, tanachReferences } from "../public/citations.js";
import tanach from "./data/tanachFallback.js";
import { hebrewText } from "./media.js";
import { uniqueUrls } from "../public/platforms.js";

function clip(ref, portion, first, last) {
  const [start, end] = [first ? ref.chapter+":"+ref.first : portion.start,
    last ? ref.lastChapter+":"+ref.last : portion.end];
  const interval = start===end ? start : start+"-"+end;
  return parseReference(interval,ref.book).numbers;
}

export const unassigned = () => ({parasha_id:"unassigned",target_kind:"parasha",target_id:null,verse_ref:null});

export function normalizeReferences(input) {
  if (input.references?.length===0 && !input.existing_link_id) return [unassigned()];
  const refs = new Map();
  const rows = input.references || [input];
  for (const [index, row] of rows.entries()) {
    if (row.target_kind==="tanach") {
      const book=tanach.find(b=>b.id===(row.book_id || row.parasha_id));
      const chapter=input.references ? undefined : row.chapter;
      const invalid={error:"invalid-reference",index};
      if (!book || (chapter && !book.verses[chapter])) return invalid;
      const parsed=tanachReferences(book,row.verse_ref,chapter);
      // The old single-chapter API allowed links with no precise verse.
      if (!row.verse_ref && chapter) parsed.push({chapter,numbers:null});
      if (!parsed.length || (chapter && parsed[0].chapter!==chapter)) return invalid;
      for (const ref of parsed) {
        const entry={parasha_id:book.id,target_kind:"tanach",target_id:book.id+":"+ref.chapter,verse_ref:ref.numbers};
        refs.set(JSON.stringify(entry),entry);
      }
      if (refs.size>40) return {error:"too-many-references",index};
      continue;
    }
    const p = portions.find(p=>p.id===row.parasha_id);
    const haft = row.target_kind==="haftarah";
    const byBook = row.book_id && portions.find(p=>p.book===row.book_id);
    const target = haft ? p?.haftarot.diaspora[0].id : null;
    if ((row.parasha_id && !p) || (row.book_id && (!byBook || haft)) ||
        (!p && (!byBook || !row.verse_ref)) || (row.target_id && target!==row.target_id)) {
      return {error:"invalid-reference",index};
    }
    const add = (section, verse) => {
      const entry = {parasha_id:section.id, target_kind:row.target_kind, target_id:target, verse_ref:verse};
      refs.set(JSON.stringify(entry),entry);
    };
    if (!row.verse_ref && (rows.length===1 || input.optionalVerses)) {
      if (byBook && p.book!==byBook.book) return {error:"invalid-reference",index};
      add(p,null);
      continue;
    }
    const parts = splitInput(row.verse_ref || "");
    let book = haft ? p.haftBook : (byBook || p).bookName;
    for (const part of parts) {
      const ref = parseReference(part,book);
      if (!ref || (byBook && ref.book!==byBook.bookName)) return {error:"invalid-reference",index};
      book=ref.book;
      if (haft) {
        // The chosen haftarah may follow a different local custom.
        add(p,ref.book+" "+ref.numbers);
      } else {
        if (!input.references && parts.length===1 && !validForPortion(ref,p)) return {error:"invalid-reference",index};
        const sections = sectionsOf(portions,ref.book,ref.chapter+":"+ref.first,ref.lastChapter+":"+ref.last);
        if (!sections.length) return {error:"invalid-reference",index};
        sections.forEach((section,i)=>add(section,clip(ref,section,i===0,i===sections.length-1)));
      }
      if (refs.size>40) return {error:"too-many-references",index};
    }
  }
  return [...refs.values()];
}

// A link remains the unit of moderation. Additional verses and URLs stay
// private until the same link is approved, including via an email token.
export function submission(row) {
  const { extras, parasha_id, target_kind, target_id, verse_ref } = row;
  const extra = extras ? JSON.parse(extras) : {};
  const references = [{parasha_id,target_kind,target_id,verse_ref}, ...(extra.references || [])];
  const urls = uniqueUrls([row.song_url,...(extra.urls || [])]);
  return {references,urls};
}

export function catalogue(rows) {
  const songs = new Map();
  for (const row of rows) {
    const { references, urls } = submission(row);
    const {extras, ...basic} = row;
    if (!songs.has(row.song_id)) {
      songs.set(row.song_id,{...basic, urls:[], references:[], submissions:[]});
    }
    const song = songs.get(row.song_id);
    song.urls=uniqueUrls([...song.urls,...urls]);
    song.submissions.push({id:row.id, references, urls});
    for (const [position, entry] of references.entries()) {
      const source = sourceFor(entry);
      if (song.references.some(r=>r.parasha_id===entry.parasha_id && r.target_kind===entry.target_kind &&
        r.source.book===source.book && r.source.numbers===source.numbers &&
        (source.ref || r.verse_ref===entry.verse_ref))) continue;
      const haftIds = ["tanach","haftarah"].includes(entry.target_kind) && source.ref ?
        haftarahPortions(portions,[source.ref]).map(p=>p.id) : [];
      if (entry.target_kind==="haftarah" && !haftIds.includes(entry.parasha_id)) haftIds.unshift(entry.parasha_id);
      song.references.push({...entry,id:row.id,position,source,haftIds,hebrew:hebrewText(source.ref)});
    }
  }
  return [...songs.values()].map(song=>{
    const revision=createHash("sha256").update(JSON.stringify([song.song_title,song.singer,song.composer,song.song_url,
      song.title_alt,song.singer_alt,song.composer_alt,
      song.submissions.map(s=>[s.id,s.urls,s.references.map(r=>[r.parasha_id,r.target_kind,r.target_id,r.verse_ref])])
    ])).digest("hex");
    if (song.references.some(r=>r.parasha_id!=="unassigned")) {
      song.references=song.references.filter(r=>r.parasha_id!=="unassigned");
    }
    const first=song.references[0];
    return {...song,revision,source:first.source,hebrew:first.hebrew};
  });
}

export function songsFor(songs, id, kind) {
  return songs.flatMap(song=>{
    const ref=song.references.find(r=>
      (kind!=="haftarah" && r.parasha_id===id && r.target_kind==="parasha") ||
      (kind!=="parasha" && r.haftIds.includes(id)));
    if (!ref) return [];
    const match=ref.haftIds.includes(id) ? {target_kind:"haftarah",parasha_id:id,target_id:id+"-haftarah"} : {};
    return [{...song,...ref,...match}];
  });
}

export function songsInChapter(songs,bookId,chapter) {
  const book=tanach.find(b=>b.id===bookId);
  if (!book || !book.verses[chapter]) return [];
  return songs.flatMap(song=>{
    const entry=song.references.find(r=>{
      if (!["tanach","tehilim"].includes(r.target_kind) || r.source.book!==book.title_en) return false;
      const ref=r.source.ref;
      return ref ? ref.chapter<=chapter && chapter<=ref.lastChapter : r.target_id===book.id+":"+chapter;
    });
    return entry ? [{...song,...entry}] : [];
  });
}
