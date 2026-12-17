import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

test("pending submissions, moderation and translated passages", { timeout: 15000 }, async t => {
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
  assert.equal((await post("/api/admin/logout",{},cookie)).status,200);
  assert.equal((await fetch(base+"/api/stats",{headers:{cookie}})).status,401);
});
