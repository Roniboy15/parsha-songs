// Run with node scripts/generateTanachFallback.mjs [saved-shape.json].
import {readFile,writeFile} from "node:fs/promises";

const url="https://www.sefaria.org/api/shape/Tanakh?depth=0";
const path=new URL("../src/data/tanachFallback.js",import.meta.url);
const file=process.argv[2];
const source=file ? JSON.parse(await readFile(file,"utf8")) : await fetch(url,{signal:AbortSignal.timeout(30000)}).then(r=>{
  if (!r.ok) throw new Error("Sefaria returned "+r.status);
  return r.json();
});
const known=new Set();
const lines=["// Chapter lengths from "+url,
  "// Verse totals are one-based, matching the chapter indices used by Hebcal.","export default ["];
for (const [section,size] of [["Prophets",21],["Writings",13]]) {
  const books=source.filter(b=>b.section===section);
  if (books.length!==size) throw new Error("Unexpected number of books in "+section);
  lines.push("  // "+section);
  for (const item of books) {
    const id=item.title.toLowerCase().replaceAll(" ","-");
    const quote=JSON.stringify;
    if (!/^[a-z-]+$/.test(id) || known.has(id) || !item.heTitle || item.length!==item.chapters.length ||
        !item.length || !item.chapters.every(n=>Number.isInteger(n)&&n>0)) throw new Error("Invalid shape for "+id);
    known.add(id);
    lines.push(`  { id: ${quote(id)}, title_en: ${quote(item.title)}, title_he: ${quote(item.heTitle)}, section: ${quote(section)}, chapters: ${item.length},`,
      `    verses: ${quote([0,...item.chapters])} },`);
  }
}
await writeFile(path,[...lines,"];",""].join("\n"));
