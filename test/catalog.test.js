import {test} from "node:test";
import assert from "node:assert/strict";
import { normalizeReferences, catalogue, songsFor, songsInChapter } from "../src/catalog.js";
import tanach from "../src/data/tanachFallback.js";
import {sourceFor} from "../src/readings.js";
import { uniqueUrls, universalLink, platform } from "../public/platforms.js";
import { matchedTracks, resolvePlatforms } from "../src/platforms.js";

const row=(verse_ref,parasha_id="vayigash")=>({parasha_id,target_kind:"parasha",verse_ref});
const spotify="https://open.spotify.com/track/3ET5BZ6WcxRZKL2HXUxPds";

test("disjoint verses, book changes and repeated verse references",()=>{
  const result=normalizeReferences({references:[row("45:3, 5–6, 48:16, 16"), row("19:6","yitro"),row("45:3")]});
  assert.deepEqual(result.map(r=>[r.parasha_id,r.verse_ref]),[
    ["vayigash","45:3"],["vayigash","45:5-6"],["vayechi","48:16"],["yitro","19:6"]
  ]);
  assert.equal(normalizeReferences({references:[row("45,3; 48,16")]}).length,2);
  assert.equal(normalizeReferences({references:[row("45:3, 45:99")]}).error,"invalid-reference");
  assert.equal(normalizeReferences({references:[row("45:3"),row("")]}).index,1);
  assert.equal(normalizeReferences({references:[row("45:3"),row("1:1","unknown")]}).index,1);
  assert.equal(normalizeReferences({references:[row("45:3,")]}).error,"invalid-reference");
});

test("a range crossing the boundary belongs to both portions",()=>{
  const result=normalizeReferences({references:[row("47:26-29")]});
  assert.deepEqual(result.map(r=>[r.parasha_id,r.verse_ref]),[["vayigash","47:26-27"],["vayechi","47:28-29"]]);
  assert.deepEqual(normalizeReferences({references:[row("45:3"),{...row("37:15"),target_kind:"haftarah"}]})[1],
    {parasha_id:"vayigash",target_kind:"haftarah",target_id:"vayigash-haftarah",verse_ref:"Ezekiel 37:15"});
});

test("multiple old links, new references and double portions count once per recording",()=>{
  const old={id:4,song_id:"a",song_title:"Sample",song_url:spotify,...row("45:3")};
  const songs=catalogue([old,{...old,id:5,extras:JSON.stringify({references:[row("48:16","vayechi")]})},
    {...old,id:6,song_id:"b",song_url:"https://youtu.be/abcdefghijk"}]);
  assert.equal(songs.length,2);
  assert.equal(songs[0].references.length,2);
  assert.equal(songsFor(songs,"vayechi").length,1);
  assert.equal(songsFor(songs,"vayigash").length,2);
  assert.equal(songsFor(songs,"vayechi")[0].verse_ref,"48:16");
});

test("known platform URL identities and MusicLink track allowlist",()=>{
  assert.equal(uniqueUrls([spotify,spotify+"?si=123","https://zingmusic.app/track/125"]).length,2);
  assert.equal(uniqueUrls(["https://youtu.be/abcdefghijk","https://youtube.com/watch?v=abcdefghijk&t=5"]).length,1);
  assert.equal(platform("https://music.apple.com/us/album/abc/111?i=222").track,"https://music.apple.com/song/222");
  assert.equal(platform("https://zingmusic.app/track/123").service,"Zing");
  assert.equal(platform("https://zingmusic.app.fake.example/track/123").service,null);
  assert.equal(universalLink(["https://example.com"]),null);
  assert.equal(new URL(universalLink([spotify+"?si=123"])).searchParams.get("q"),spotify);
  assert.deepEqual(matchedTracks({success:true,data:[{type:"track",platforms:{
    spotify,youtube:"https://example.com/watch?v=abcdefghijk",apple_music:"https://music.apple.com/song/222",
    youtube_music:"javascript:alert(1)"
  }}]}),[spotify,"https://music.apple.com/song/222"]);
  assert.deepEqual(matchedTracks({success:true,data:[{type:"album",platforms:{spotify}}]}),[]);
});

test("automatic platform matching uses a server key and caches results",async t=>{
  const old=process.env.MUSICLINK_API_KEY;
  t.after(()=>{
    if (old===undefined) delete process.env.MUSICLINK_API_KEY;
    else process.env.MUSICLINK_API_KEY=old;
  });
  const apple="https://music.apple.com/song/123";
  const mock=t.mock.method(globalThis,"fetch",async(url,opts)=>{
    assert.equal(url.origin,"https://api.musiclink.one");
    assert.equal(url.searchParams.get("q"),spotify);
    assert.equal(opts.headers.Authorization,"Bearer example");
    return Response.json({success:true,data:[{type:"track",platforms:{spotify,apple_music:apple}}]});
  });
  delete process.env.MUSICLINK_API_KEY;
  assert.deepEqual(await resolvePlatforms([spotify]),[]);
  process.env.MUSICLINK_API_KEY="example";
  assert.deepEqual(await resolvePlatforms(["https://zingmusic.app/track/123"]),[]);
  assert.equal(mock.mock.callCount(),0);
  assert.deepEqual(await resolvePlatforms([spotify+"?si=abc"]),[spotify,apple]);
  assert.deepEqual(await resolvePlatforms([spotify]),[spotify,apple]);
  assert.equal(mock.mock.callCount(),1);
});

test("selecting only a book assigns every passage, even across a boundary",async()=>{
  const {previewPortions}=await import("../public/citations.js");
  const {portions,torahCounts}=await import("../src/readings.js");
  const book=(book_id,verse_ref)=>({book_id,verse_ref,target_kind:"parasha"});
  const result=normalizeReferences({references:[book("bereshit","45:3, 48:16"),book("shemot","19:6")]});
  assert.deepEqual(result.map(r=>r.parasha_id),["vayigash","vayechi","yitro"]);
  for (const p of portions) {
    for (const verse of [p.start,p.end]) {
      assert.equal(previewPortions(portions,p,verse,torahCounts)[0].id,p.id);
      assert.equal(normalizeReferences({references:[book(p.book,verse)]})[0].parasha_id,p.id);
    }
  }
  for (const value of ["47:26–29","47,26-29","45:3, 5, 48:16"]) {
    assert.deepEqual(previewPortions(portions,portions[0],value,torahCounts).map(p=>p.id),["vayigash","vayechi"]);
  }
  for (const value of ["45:99","0:1","47:31-28","48:16,","Exodus 19:6"]) {
    assert.equal(previewPortions(portions,portions[0],value,torahCounts).length,0);
    assert.equal(normalizeReferences({references:[book("bereshit",value)]}).error,"invalid-reference");
  }
  assert.equal(normalizeReferences({references:[book("other","1:1")]}).error,"invalid-reference");
  assert.equal(normalizeReferences({references:[book("bereshit",null)]}).error,"invalid-reference");
});

const free=(book_id,verse_ref)=>({book_id,verse_ref,target_kind:"tanach"});

test("independent Nevi'im and Ketuvim passages use actual chapter and verse limits",()=>{
  assert.equal(new Set(tanach.map(b=>b.id)).size,34);
  for (const b of tanach) {
    assert.equal(b.chapters,b.verses.length-1);
    for(let chapter=1;chapter<=b.chapters;chapter++) {
      const max=b.verses[chapter];
      const [stored]=normalizeReferences({references:[free(b.id,chapter+":"+max)]});
      assert.equal(stored.target_id,b.id+":"+chapter);
      assert.equal(sourceFor(stored).ref.last,max);
      const invalid=normalizeReferences({references:[free(b.id,chapter+":"+(max+1))]});
      assert.equal(invalid.error,"invalid-reference");
    }
  }
  for (const item of [free("bogus","2:11"),free("psalms",""),free("psalms","Isaiah 2:11"),
      free("psalms","151:1"),free("isaiah","1:1, 0"),free("psalms","1:6-2:13")]) {
    assert.equal(normalizeReferences({references:[row("45:3"),item]}).index,1);
  }
  assert.equal(normalizeReferences({references:[free("psalms","1:1, 3, 5-6, 3, 2:12")]}).length,4);
  assert.equal(normalizeReferences({references:[free("psalms",Array.from({length:41},(_,i)=>(i+1)+":1").join(", "))]}).error,"too-many-references");
  const [old]=normalizeReferences({...free("psalms","3"),chapter:1});
  assert.equal(old.verse_ref,"1:3");
  assert.equal(sourceFor({target_kind:"tehilim",target_id:"1",verse_ref:"1:1"}).book,"Psalms");
});

test("a mixed recording appears in its Torah portion and separate Tanach chapters once",()=>{
  const [first,...rest]=normalizeReferences({references:[
    row("32:25","vayishlach"),free("isaiah","2:11"),free("psalms","1:5-2:1, 2:3")
  ]});
  const songs=catalogue([{id:1,song_id:"a",song_title:"Venisgov (MBD)",...first,extras:JSON.stringify({references:rest})}]);
  assert.equal(songs.length,1);
  assert.equal(songsFor(songs,"vayishlach","parasha").length,1);
  assert.equal(songsFor(songs,"vayishlach","haftarah").length,0);
  assert.equal(songsFor(songs,"isaiah").length,0);
  assert.equal(songsInChapter(songs,"isaiah",2)[0].source.numbers,"2:11");
  assert.equal(songsInChapter(songs,"psalms",1).length,1);
  assert.equal(songsInChapter(songs,"psalms",2).length,1);
  assert.equal(songsInChapter(songs,"psalms",3).length,0);
});
