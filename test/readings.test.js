import test from "node:test";
import assert from "node:assert/strict";
import { currentReading, parseReference, sourceFor, portions, validForPortion } from "../src/readings.js";
import { media } from "../public/ui.js";

test("all 54 existing ids retain valid, contiguous Torah ranges", () => {
  assert.equal(portions.length,54);
  assert.equal(new Set(portions.map(p=>p.name_he)).size,54);
  assert.ok(portions.every(p=>/[א-ת]/.test(p.name_he)));
  assert.equal(portions.find(p=>p.id==="matot").name_he,"מטות");
  assert.equal(portions.find(p=>p.id==="masei").name_he,"מסעי");
  for (const p of portions) {
    assert.ok(validForPortion(parseReference(p.start,p.bookName),p));
    assert.ok(validForPortion(parseReference(p.end,p.bookName),p));
    assert.ok(p.haftBook && p.haftarot.diaspora[0].id === p.id+"-haftarah");
  }
});
test("weekly reading, Shabbat, holiday weeks and regional differences", () => {
  const read = (date,loc) => currentReading(loc, new Date(date));
  assert.deepEqual(read("2026-12-17").ids,["vayigash"]);
  assert.equal(read("2026-12-19").date,"2026-12-19");
  assert.deepEqual(read("2026-12-20").ids,["vayechi"]);
  assert.deepEqual(read("2026-04-18").ids,["tazria","metzora"]);
  assert.equal(read("2026-04-04").date,"2026-04-11");
  assert.equal(read("2026-04-04").skipped,true);
  assert.deepEqual(read("2026-05-30","diaspora").ids,["naso"]);
  assert.deepEqual(read("2026-05-30","israel").ids,["behaalotecha"]);
});
test("handles legacy Hebrew, named and chapter-only references", () => {
  assert.equal(parseReference("א׳ א","Genesis").numbers,"1:1");
  assert.equal(parseReference("Jeremia 2:2 (Sefardim)","Isaiah").book,"Jeremiah");
  assert.equal(parseReference("Shoftim 5:3-5").book,"Judges");
  assert.equal(parseReference("19:9 (and Rashi)","Exodus").numbers,"19:9");
  assert.equal(parseReference("אִישׁ אֶת רֵעֵהוּ יַעְזֹרוּ").numbers,"41:6");
  assert.equal(sourceFor({parasha_id:"lech-lecha",target_kind:"haftarah",verse_ref:"40:31"}).book,"Isaiah");
  assert.equal(sourceFor({target_kind:"tanach",target_id:"psalms:23",verse_ref:"1-2"}).numbers,"23:1-2");
});
test("validates both ends of ranges and rejects invalid references", () => {
  const p=portions.find(p=>p.id==="vayigash");
  for (const ref of ["45:3–4","44,18","47:27","45:28-46:1"]) assert.ok(validForPortion(parseReference(ref,"Genesis"),p));
  for (const ref of ["44:17","47:27-28","45:16-10","47:100","0:1","other 45:3","45:3-100:1"]) assert.ok(!validForPortion(parseReference(ref,"Genesis"),p));
});
test("restricts music links to HTTP(S) and recognizes Spotify tracks", () => {
  assert.equal(media("javascript:alert(1)").href,undefined);
  assert.equal(media("https://open.spotify.com/track/3ET5BZ6WcxRZKL2HXUxPds?si=x").image,"/api/cover/3ET5BZ6WcxRZKL2HXUxPds");
  assert.equal(media("https://youtu.be/example").service,"YouTube");
});
