import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

async function setup(t) {
  const folder = await mkdtemp(join(tmpdir(), "parasha-test-"));
  const token = randomUUID();
  // Isolate the test database, environment, and notification transport.
  const server = spawn(process.execPath, [fileURLToPath(new URL("../src/server.js", import.meta.url))], {
    cwd: folder, env: { ADMIN_TOKEN: token, PORT: "0", HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "inherit"]
  });
  t.after(async () => {
    if (server.exitCode === null) {
      const done = once(server,"exit");
      server.kill();
      await done;
    }
    await rm(folder, {recursive:true,force:true});
  });
  const [output] = await once(server.stdout, "data");
  const base = output.toString().match(/http:\/\/127.0.0.1:\d+/)[0];
  const post = (path, body, cookie="") => fetch(base+path, {
    method:"POST", headers:{"Content-Type":"application/json",cookie}, body:JSON.stringify(body)
  });
  const library = () => fetch(base+"/api/library").then(r=>r.json());
  const input = {
    song: { title:"Test" }, target_kind:"parasha", parasha_id:"vayigash", verse_ref:"45:3-4"
  };
  assert.equal((await post("/api/links",{...input,verse_ref:"1:1"})).status,400);
  const row = await (await post("/api/links",input)).json();
  assert.equal(row.status,"pending");
  assert.equal((await library()).songs.length,0);
  const approve = "/api/admin/links/"+row.link_id+"/approve";
  assert.equal((await post(approve,{})).status,401);
  const verseUrl = base+"/api/passage/"+row.link_id+"?lang=";
  assert.equal((await fetch(verseUrl+"de")).status,404);
  const session = await post("/api/admin/login",{token});
  const cookie = session.headers.get("set-cookie").split(";")[0];
  assert.equal((await post(approve,{},cookie)).status,200);
  const stats = await fetch(base+"/api/stats",{headers:{cookie}});
  assert.equal((await stats.json()).unique,0);
  const [song] = (await library()).songs;
  assert.equal(song.source.numbers,"45:3-4");
  assert.match(song.hebrew,/י/);
  assert.ok(!("approval_token" in song));
  for (const lang of ["he","de","en"]) {
    const data = await (await fetch(verseUrl+lang)).json();
    assert.equal(data.verses.length,2);
    assert.ok(data.verses.every(v=>/\p{Script=Hebrew}/u.test(v.text)));
    assert.ok(data.verses.every(v=>!!v.translation === (lang!=="he")));
  }
  assert.equal((await fetch(verseUrl+"fr")).status,400);
  return {base,post,cookie,row,verseUrl,library,song};
}

test("admin highlights and restoring an archived song with multiple submissions", {timeout:15000}, async t=>{
  const {base,post,cookie,row,verseUrl,library,song}=await setup(t);
  const markBody=async(language,ranges)=>{
    const {marks}=await (await fetch(verseUrl+language)).json();
    return {link:row.link_id,position:0,language,ranges,revision:marks[language].revision};
  };
  const highlights=async language=>(await (await fetch(verseUrl+language)).json()).marks;
  const markQueue=async()=>(await fetch(base+"/api/admin/marks",{headers:{cookie}})).json();
  const publish=(body,auth=cookie)=>fetch(base+"/api/admin/marks",{
    method:"PUT",headers:{"Content-Type":"application/json",cookie:auth},body:JSON.stringify(body)
  });
  const suggestion=await markBody("he",[[0,0],[3,4]]);
  assert.equal((await fetch(base+"/api/admin/marks")).status,401);
  assert.equal((await publish(suggestion,"")).status,401);
  for(const change of [{ranges:[[3,2]]},{ranges:[[0,19999]]},{ranges:[[-1,0]]},{language:"fr"},{status:"approved"}]) {
    assert.equal((await post("/api/marks",{...suggestion,...change})).status,400);
  }
  assert.equal((await post("/api/marks",{...suggestion,position:1})).status,404);
  assert.equal((await (await post("/api/marks",suggestion)).json()).status,"pending");
  assert.equal((await post("/api/marks",suggestion)).status,409);
  const [pendingMark]=await markQueue();
  assert.deepEqual(pendingMark.ranges,suggestion.ranges);
  assert.deepEqual((await highlights("en")).he.ranges,[]);
  const approveMark="/api/admin/marks/"+pendingMark.id+"/approve";
  const target={link:suggestion.link,position:0};
  assert.equal((await post(approveMark,target)).status,401);
  assert.equal((await post(approveMark,target,cookie)).status,200);
  assert.equal((await post(approveMark,target,cookie)).status,409);
  assert.deepEqual(await markQueue(),[]);
  assert.deepEqual((await highlights("de")).he.ranges,suggestion.ranges);
  assert.deepEqual((await highlights("de")).de.ranges,[]);
  assert.equal((await publish({...suggestion,ranges:[]})).status,409);
  const other=await markBody("en",[[1,3]]);
  assert.equal((await post("/api/marks",other)).status,200);
  const [toReject]=await markQueue();
  const rejectPath=base+"/api/admin/marks/"+toReject.id;
  assert.equal((await fetch(rejectPath,{method:"DELETE"})).status,401);
  assert.equal((await fetch(rejectPath,{method:"DELETE",headers:{cookie}})).status,200);
  assert.deepEqual(await markQueue(),[]);
  assert.deepEqual((await highlights("en")).en.ranges,[]);
  assert.equal((await publish(other)).status,200);
  assert.deepEqual((await highlights("en")).en.ranges,other.ranges);
  assert.deepEqual((await highlights("en")).he.ranges,suggestion.ranges);
  assert.equal((await publish(await markBody("he",[]))).status,200);
  assert.deepEqual((await highlights("he")).he.ranges,[]);
  const live=await markBody("he",[[2,3]]);
  assert.equal((await (await post("/api/marks",live,cookie)).json()).status,"approved");
  assert.deepEqual(await markQueue(),[]);
  assert.deepEqual((await highlights("de")).he.ranges,live.ranges);
  assert.equal((await library()).isAdmin,false);
  assert.equal((await (await fetch(base+"/api/library",{headers:{cookie}})).json()).isAdmin,true);
  const total=async()=>Number((await (await fetch(base+"/api/total-songs")).json()).total);
  const privateArchive=base+"/api/admin/archive";
  const archive=async()=> (await fetch(privateArchive,{headers:{cookie}})).json();
  const linkOnly={existing_link_id:row.link_id,song:{title:"Test",urls:["https://zingmusic.app/track/1234"]},references:[]};
  const pendingUrl=await (await post("/api/links",linkOnly)).json();
  const original=async()=>(await library()).songs.find(item=>item.song_id===song.song_id);
  assert.deepEqual((await original()).urls,[]);
  assert.equal((await post("/api/admin/links/"+pendingUrl.link_id+"/approve",{},cookie)).status,200);
  assert.deepEqual((await original()).urls,linkOnly.song.urls);
  assert.equal((await original()).references.length,1);
  assert.equal(await total(),1);
  const songUrl=base+"/api/songs/"+song.song_id;
  assert.equal((await fetch(songUrl,{method:"DELETE"})).status,401);
  assert.equal((await fetch(songUrl,{method:"DELETE",headers:{cookie}})).status,200);
  assert.equal(await total(),0);
  assert.equal((await fetch(verseUrl+"de")).status,404);
  assert.equal((await library()).songs.some(s=>s.song_id===song.song_id),false);
  assert.equal((await archive())[0].song_id,song.song_id);
  assert.equal((await post("/api/admin/archive/songs/"+song.song_id+"/restore",{},cookie)).status,200);
  assert.equal(await total(),1);
  assert.deepEqual((await highlights("he")).he.ranges,live.ranges);
  assert.deepEqual((await original()).urls,linkOnly.song.urls);
  assert.deepEqual(await archive(),[]);
});

test("pending submissions, moderation and translated passages", { timeout: 15000 }, async t => {
  const {base,post,cookie,row,verseUrl,library,song}=await setup(t);
  const payload={
    song:{title:"Local test",external_url:"https://open.spotify.com/track/3ET5BZ6WcxRZKL2HXUxPds",
      urls:["https://zingmusic.app/track/123","https://youtu.be/abcdefghijk"]},
    references:[
      {target_kind:"parasha",book_id:"bereshit",verse_ref:"45:3-4, 48:16"},
      {target_kind:"parasha",book_id:"shemot",verse_ref:"19:6"}
    ]
  };
  const multiple=await (await post("/api/links",payload)).json();
  const linkId=multiple.link_id;
  const total=async()=>Number((await (await fetch(base+"/api/total-songs")).json()).total);
  assert.equal(await total(),1);
  assert.equal((await library()).songs.length,1);
  assert.equal((await fetch(base+"/api/platforms/"+linkId)).status,404);
  const pending=await (await fetch(base+"/api/admin/links/pending",{headers:{cookie}})).json();
  assert.equal(pending.length,1);
  assert.equal(pending[0].references.length,3);
  assert.equal(pending[0].urls.length,3);
  assert.equal((await post("/api/admin/links/"+linkId+"/approve",{},cookie)).status,200);
  assert.equal(await total(),2);
  const published=(await library()).songs.find(s=>s.id===linkId);
  assert.equal(published.references.length,3);
  assert.equal(published.urls.length,3);
  const search=await (await fetch(base+"/api/search/songs?q=local")).json();
  assert.equal(search.length,1);
  assert.equal(search[0].references.length,3);
  for (const r of published.references) {
    const links=await (await fetch(base+"/api/links?parasha_id="+r.parasha_id)).json();
    assert.equal(links.filter(s=>s.id===linkId).length,1);
    const result=await (await fetch(base+"/api/passage/"+linkId+"?lang=en&position="+r.position)).json();
    assert.ok(result.verses.every(v=>v.text && v.translation));
  }
  assert.equal((await post("/api/links",payload)).status,409);
  const extra=await post("/api/links",{
    song:{title:"New spelling",external_url:payload.song.external_url+"?si=x"},
    references:[{target_kind:"parasha",parasha_id:"bereshit",verse_ref:"1:1"}]},cookie);
  assert.equal(extra.status,200);
  assert.equal(await total(),2);
  assert.equal((await library()).songs.find(s=>s.song_id===published.song_id).references.length,4);
  assert.equal((await fetch(base+"/api/links/"+linkId,{method:"DELETE",headers:{cookie}})).status,200);
  assert.equal((await library()).songs.find(s=>s.song_id===published.song_id).references.length,1);

  const privateArchive=base+"/api/admin/archive";
  const archive=async()=> (await fetch(privateArchive,{headers:{cookie}})).json();
  assert.equal((await fetch(privateArchive)).status,401);
  assert.equal((await archive())[0].link_id,linkId);
  assert.equal((await post("/api/admin/archive/links/"+linkId+"/restore",{})).status,401);
  assert.equal((await post("/api/admin/archive/links/"+linkId+"/restore",{},cookie)).status,200);
  assert.equal((await library()).songs.find(s=>s.song_id===published.song_id).references.length,4);
  const linkOnly={existing_link_id:row.link_id,song:{title:"Test",urls:["https://zingmusic.app/track/1234"]},references:[]};
  const pendingUrl=await (await post("/api/links",linkOnly)).json();
  const original=async()=>(await library()).songs.find(item=>item.song_id===song.song_id);
  assert.deepEqual((await original()).urls,[]);
  assert.equal((await post("/api/admin/links/"+pendingUrl.link_id+"/approve",{},cookie)).status,200);
  assert.deepEqual((await original()).urls,linkOnly.song.urls);
  assert.equal((await original()).references.length,1);
  assert.equal(await total(),2);
  assert.equal((await post("/api/links",linkOnly)).status,409);
  assert.equal((await post("/api/links",{...linkOnly,existing_link_id:999})).status,400);
  const put=(songId,body,session=cookie)=>fetch(base+"/api/admin/links/"+songId,{
    method:"PUT",headers:{"Content-Type":"application/json",cookie:session},body:JSON.stringify(body)
  });
  const readPending=async()=>(await fetch(base+"/api/admin/links/pending",{headers:{cookie}})).json();
  assert.equal((await post("/api/links",{song:{title:"  "}})).status,400);
  const justTitle=await (await post("/api/links",{song:{title:"Title alone"}})).json();
  assert.equal(justTitle.status,"pending");
  const [queued]=await readPending();
  assert.equal(queued.parasha_id,"unassigned");
  const edited={
    song:{title:"Revised",singer:"Test singer",composer:"Test composer",external_url:"https://youtu.be/Qwerty00001",
      urls:["https://zingmusic.app/track/54321"]},
    revision:queued.revision,pending:true,
    references:[{parasha_id:"vayigash",target_kind:"parasha",verse_ref:"45:3-4,48:16"}]
  };
  assert.equal((await put(queued.id,edited,"")).status,401);
  assert.equal((await put(queued.id,edited)).status,200);
  assert.equal((await put(queued.id,edited)).status,409);
  const [verified]=await readPending();
  assert.equal(verified.singer,edited.song.singer);
  assert.equal(verified.composer,edited.song.composer);
  assert.equal(verified.references.length,2);
  assert.equal(await total(),2);
  assert.equal((await post("/api/admin/links/"+queued.id+"/approve",{},cookie)).status,200);
  assert.equal(await total(),3);
  const getEdited=async()=>(await library()).songs.find(r=>r.id===queued.id);
  const publishedEdit=await getEdited();
  assert.equal(publishedEdit.urls.length,2);
  assert.equal((await (await fetch(base+"/api/search/songs?q=composer")).json()).length,1);
  edited.pending=false;
  edited.revision=publishedEdit.revision;
  edited.song={title:"New title",singer:null,composer:"Second name",external_url:null,urls:[]};
  edited.references=[{target_kind:"parasha",parasha_id:"yitro",verse_ref:"19:99"}];
  assert.equal((await put(queued.id,edited)).status,400);
  assert.equal((await getEdited()).song_title,"Revised");
  edited.references[0].verse_ref="19:6";
  assert.equal((await put(queued.id,edited)).status,200);
  const changed=await getEdited();
  assert.equal(changed.singer,null);
  assert.equal(changed.composer,"Second name");
  assert.equal(changed.references.length,1);
  assert.equal(changed.parasha_id,"yitro");
  assert.equal(changed.urls.length,0);
  assert.equal(changed.song_id,publishedEdit.song_id);
  assert.equal(await total(),3);
  assert.equal((await post("/api/links",{song:{title:"New trial",singer:"New artist",composer:"New composer"}})).status,200);
  assert.equal((await readPending())[0].singer,"New artist");
  const free=(book_id,verse_ref)=>({book_id,target_kind:"tanach",verse_ref});
  const mixed={song:{title:"Mixed recording"},references:[
    {target_kind:"parasha",book_id:"bereshit",verse_ref:"32:25"},free("isaiah","2:11"),free("psalms","121:1-2")
  ]};
  const byChapter=async(book,chapter)=>(await fetch(base+"/api/links-tanach?book_id="+book+"&chapter="+chapter)).json();
  const created=await (await post("/api/links",mixed)).json();
  assert.equal(created.status,"pending");
  assert.equal((await byChapter("isaiah",2)).length,0);
  assert.equal((await fetch(base+"/api/passage/"+created.link_id+"?lang=de&position=1")).status,404);
  assert.equal((await post("/api/admin/links/"+created.link_id+"/approve",{},cookie)).status,200);
  assert.equal(await total(),4);
  const [isaiah]=await byChapter("isaiah",2);
  assert.equal(isaiah.target_kind,"tanach");
  assert.equal(isaiah.references.length,3);
  assert.equal(isaiah.references[0].parasha_id,"vayishlach");
  assert.equal((await byChapter("psalms",121))[0].song_id,isaiah.song_id);
  for (const lang of ["de","en","he"]) {
    const result=await (await fetch(base+"/api/passage/"+created.link_id+"?lang="+lang+"&position=1")).json();
    assert.equal(result.verses[0].number,"11");
    assert.equal(!!result.verses[0].translation,lang!=="he");
  }
  const newPassages={existing_link_id:created.link_id,song:mixed.song,references:[free("psalms","121:1-2, 4")]};
  assert.equal((await post("/api/links",newPassages,cookie)).status,200);
  assert.equal((await byChapter("psalms",121)).length,1);
  assert.equal(await total(),4);
  assert.equal((await post("/api/links",{song:{title:"Psalms only"},references:[free("psalms","84:3")]},cookie)).status,200);
  assert.equal((await byChapter("psalms",84))[0].references.length,1);
  assert.equal(await total(),5);
  await fetch(base+"/?view=search",{headers:{"user-agent":"iPhone Mobile"}});
  await fetch(base+"/?p=bereshit",{headers:{"user-agent":"Windows NT"}});
  const summary=await (await fetch(base+"/api/stats?days=7",{headers:{cookie}})).json();
  assert.equal(summary.period.daily.length,7);
  assert.equal(summary.period.views,2);
  assert.equal(summary.period.unique,1);
  assert.equal(summary.period.devices.length,2);
  assert.equal(summary.period.entries.length,2);
  assert.equal(JSON.stringify(summary).includes("127.0.0.1"),false);
  assert.equal((await fetch(base+"/api/stats?days=300",{headers:{cookie}})).status,400);
  assert.equal((await post("/api/admin/logout",{},cookie)).status,200);
  assert.equal((await fetch(base+"/api/stats",{headers:{cookie}})).status,401);
});
