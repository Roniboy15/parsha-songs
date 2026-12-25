import test from "node:test";
import assert from "node:assert/strict";
import {writing,nameVariants,displayName,sameName} from "../public/song-names.js";
import {artistKey,artistList,artistMatches,pairedArtists} from "../public/artists.js";
import {wordParts,mergeRanges} from "../public/words.js";
import {haftarahPortions} from "../public/citations.js";
import {portions,parseReference} from "../src/readings.js";
import {catalogue,normalizeReferences,songsFor,songsInChapter} from "../src/catalog.js";

test("Haftarah matching respects gaps, overlaps, alternative customs and book names",()=>{
  const ids=(book,n)=>haftarahPortions(portions,[parseReference(n,book)]).map(p=>p.id);
  assert.deepEqual(ids("Isaiah","54:12"),["noach","reeh"]);
  assert.deepEqual(ids("Jeremiah","1:2"),["shemot","matot"]);
  assert.deepEqual(ids("Isaiah","29:20-21"),[]);
  assert.deepEqual(ids("Isaiah","29:21-22"),["shemot"]);
  assert.deepEqual(ids("Isaiah","29:23"),["shemot"]);
  assert.deepEqual(ids("Isaiah","29:24"),[]);
  assert.deepEqual(ids("Psalms","54:2"),[]);
  for(const p of portions) for(const r of p.haftRanges) for(const v of [r.start,r.end]) {
    assert.ok(ids(r.book,v).includes(p.id),p.id+" "+r.book+" "+v);
  }
});

test("one independent reference is available by chapter and in each relevant haftarah",()=>{
  const [first]=normalizeReferences({references:[{target_kind:"tanach",book_id:"isaiah",verse_ref:"54:12"}]});
  const songs=catalogue([{id:2,song_id:"a",...first},{id:3,song_id:"a",...first}]);
  assert.equal(songs.length,1);
  assert.equal(songs[0].references.length,1);
  assert.equal(songsInChapter(songs,"isaiah",54).length,1);
  for(const id of ["noach","reeh"]) {
    assert.equal(songsFor(songs,id).length,1);
    assert.equal(songsFor(songs,id,"haftarah")[0].parasha_id,id);
    assert.equal(songsFor(songs,id,"parasha").length,0);
  }
});

test("artist suggestions match transliterations, typos, initials and existing composers",()=>{
  const list=artistList([{singer:"Avraham Fried",composer:"Example Person"}]);
  for(const [q,name] of [["Shemkey","Yaakov Shwekey"],["Frid","Avraham Fried"],
    ["M.B.D.","Mordechai Ben David"],["Avarham","Avraham Fried"],["Persn","Example Person"],["פריד","אברהם פריד"]]) {
    assert.equal(artistMatches(list,q)[0],name);
  }
  assert.equal(artistKey("A. Free-d"),artistKey("a freed"));
  assert.deepEqual(artistMatches(list,""),[]);
  assert.deepEqual(artistMatches(list,"zzz"),[]);
});

test("spelling preference is independent for each field and falls back to a single name",()=>{
  const song={song_title:"5787 • שִׁיר",title_alt:"A Song",singer:"Sarah",singer_alt:"שרה",composer:"יאיר"};
  assert.equal(writing(song.song_title),"he");
  assert.equal(writing("🎵 …Éli"),"en");
  assert.equal(writing(" 12. Avraham (אברהם)"),"en");
  assert.equal(displayName(song,"title","de"),"A Song");
  assert.equal(displayName(song,"title","he"),song.song_title);
  assert.equal(displayName(song,"singer","he"),"שרה");
  assert.equal(displayName(song,"singer","en"),"Sarah");
  assert.equal(displayName(song,"composer","en"),"יאיר");
  assert.deepEqual(nameVariants({title:"Solo"},"title"),["Solo"]);
  assert.ok(sameName(song,{title:"A Song"},"title"));
  assert.ok(!sameName(song,{singer:"Someone"},"singer"));
});

test("artist suggestions work in both directions for known and submitted pairs",()=>{
  const list=artistList([{singer:"יהודה זיו",singer_alt:"Yehuda Ziv",composer:"Mira",composer_alt:"מירה"}]);
  assert.equal(artistMatches(list,"זיו")[0],"יהודה זיו");
  assert.equal(artistMatches(list,"Yehdu")[0],"Yehuda Ziv");
  assert.deepEqual(pairedArtists(list,"Yehuda Ziv","he"),["יהודה זיו"]);
  assert.deepEqual(pairedArtists(list,"יהודה זיו","en"),["Yehuda Ziv"]);
  assert.deepEqual(pairedArtists(list,"מירה","en"),["Mira"]);
  assert.deepEqual(pairedArtists(list,"MBD","he"),["מרדכי בן דוד"]);
  assert.deepEqual(pairedArtists(list,"Unknown","he"),[]);
});

test("word indexing preserves niqqud, splits maqaf and crosses verses without counting punctuation",()=>{
  const verses=[{number:"1",text:"וַיֹּאמֶר אֶל־יוֹסֵף׃"},{number:"2",text:"אֲנִי יוֹסֵף"}];
  const parts=wordParts(verses,"he");
  assert.deepEqual(parts.map(v=>v.parts.map(p=>p.text).join("")),verses.map(v=>v.text));
  assert.deepEqual(parts.flatMap(v=>v.parts).filter(p=>p.index!=null).map(p=>p.index),[0,1,2,3,4]);
  assert.deepEqual(mergeRanges([[4,4],[0,0],[1,2],[2,2]]),[[0,2],[4,4]]);
});

test("Wikidata artist suggestions include English and Hebrew alongside local aliases",()=>{
  const artists=artistList([]);
  assert.ok(artists.length>=150);
  assert.ok(artistMatches(artists,"Waldne").includes("Yitzy Waldner"));
  assert.ok(pairedArtists(artists,"Yitzy Waldner","he").length);
});
