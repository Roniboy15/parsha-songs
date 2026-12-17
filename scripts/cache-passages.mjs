// Optional offline copies of public-domain editions for approved references.
// Usage: node scripts/cache-passages.mjs https://parasha-songs.com/api/library
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { sourceFor } from "../src/readings.js";
import { loadVersions, nameOf } from "../src/media.js";
const from = process.argv[2];
const rows = from.startsWith("https://") ? (await (await fetch(from)).json()).songs : JSON.parse(readFileSync(from));
const refs = rows.flatMap(song=>song.references || [song]).map(sourceFor).map(s=>s.ref).filter(Boolean);
const file = new URL("../data/passages.json",import.meta.url);
const cache = existsSync(file) ? JSON.parse(readFileSync(file)) : {};
for (const ref of refs) {
  const key = nameOf(ref);
  if (cache[key]?.length === 3) continue;
  try {
    const versions = await loadVersions(key);
    const pd = versions.filter(v => ["PD","Public Domain"].includes(v.license));
    if (pd.length) cache[key] = pd;
    console.log(key, pd.map(v=>v.actualLanguage).join(" "));
    writeFileSync(file, JSON.stringify(cache,null,2)+"\n");
  } catch (err) {
    console.warn(key,err.message);
    if (err.message.includes("429")) break;
  }
  await delay(5200);
}
