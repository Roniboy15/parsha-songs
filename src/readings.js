import { readFileSync } from "node:fs";
import { HDate, getSedra, parshiot } from "@hebcal/core";
import { getLeyningForParsha, NUM_VERSES } from "@hebcal/leyning";
import tanach from "./data/tanachFallback.js";

const data = JSON.parse(readFileSync(new URL("../data/parshiot.json", import.meta.url)));
export const portions = data.parshiot.map(p => {
  // Stable database ids differ from some of Hebcal's transliterations.
  const reading = getLeyningForParsha(parshiot[p.order_index - 1]);
  const first = reading.fullkriyah[1];
  const last = reading.fullkriyah[7];
  const haftarah = { id: p.id + "-haftarah", name: reading.haftara };
  return {
    ...p, start: first.b, end: last.e, bookName: first.k,
    haftarot: { diaspora: [haftarah], israel: [haftarah] },
    haftBook: reading.haftara.split(/ \d+:/)[0],
  };
});

export const books = Object.fromEntries([
  ...portions.map(p => [p.bookName, p.book_he]),
  ...tanach.map(b => [b.title_en, b.title_he])
]);

export function currentReading(loc = "diaspora", now = new Date()) {
  const timeZone = loc === "israel" ? "Asia/Jerusalem" : "Europe/Zurich";
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(now);
  const [y, m, d] = day.split("-").map(Number);
  const today = new HDate(new Date(y, m - 1, d));
  let saturday = today.onOrAfter(6);
  // A festival can displace one or more weekly readings.
  for (let week = 0; week < 4; week++, saturday = saturday.add(7, "d")) {
    const result = getSedra(saturday.getFullYear(), loc === "israel").lookup(saturday);
    if (result.chag || !result.num) continue;
    const group = [result.num].flat().map(n => portions[n - 1]);
    return {
      ok: true, date: saturday.greg().toLocaleDateString("sv-SE"), skipped: week > 0,
      ids: group.map(p => p.id), parasha: group[0], haftarot: group[0].haftarot[loc]
    };
  }
  throw new Error("No weekly reading found");
}

const aliases = new Map();
for (const [en, he] of Object.entries(books)) {
  aliases.set(en.toLowerCase(), en);
  aliases.set(he, en);
}
for (const p of portions) aliases.set(p.book, p.bookName);
for (const [name, book] of Object.entries({
  shoftim: "Judges", jeremia: "Jeremiah", shmuel: "I Samuel",
  jesaja: "Isaiah", tehilim: "Psalms", tehillim: "Psalms", bereschit: "Genesis"
})) aliases.set(name, book);

// Old submissions sometimes contain the opening words instead of a citation.
const incipits = [
  [/^איש את רעהו יעזרו/, "Isaiah 41:6"],
  [/^הלוא ידעת אם לא שמעת/, "Isaiah 40:28"]
];

export function parseReference(raw, fallback, chapterHint) {
  let ref = String(raw || "").trim().replace(/[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g, "")
    .replace(/[–—־]/g, "-").replace(/\s*\(.*?\)\s*$/, "").trim();
  for (const [pattern, citation] of incipits) if (pattern.test(ref)) ref = citation;
  if (/^[א-ת]{1,3}[׳'״"]?\s+[א-ת]{1,3}[׳'״"]?$/.test(ref)) {
    const letters = "אבגדהוזחטיכלמנסעפצקרשת";
    const values = [1,2,3,4,5,6,7,8,9,10,20,30,40,50,60,70,80,90,100,200,300,400];
    ref = ref.replace(/[׳'״"]/g, "").split(/\s+/).map(s =>
      [...s].reduce((n, c) => n + (values[letters.indexOf(c)] || 0), 0)).join(":");
  }
  if (chapterHint && /^\d+(-\d+)?$/.test(ref)) ref = chapterHint + ":" + ref;
  const match = ref.match(/^(?:(.+?)\s+)?(\d{1,3})\s*[:,.]\s*(\d{1,3})(?:\s*-\s*(?:(\d{1,3})\s*[:,.]\s*)?(\d{1,3}))?$/);
  if (!match) return null;
  const book = match[1] ? aliases.get(match[1].toLowerCase()) : fallback;
  const chapter = +match[2], first = +match[3], lastChapter = +(match[4] || chapter), last = +(match[5] || first);
  if (!book || !books[book] || !first || !chapter || !last || chapter > lastChapter || lastChapter > chapter + 1) return null;
  const counts = NUM_VERSES[book];
  if (counts && (!(first <= counts[chapter]) || !(last <= counts[lastChapter]))) return null;
  if (lastChapter === chapter && last < first) return null;
  const count = chapter === lastChapter ? last - first + 1 : (counts?.[chapter] || 0) - first + 1 + last;
  if (count > 60 || (lastChapter !== chapter && !counts)) return null;
  let numbers = chapter + ":" + first;
  if (lastChapter !== chapter) numbers += "-" + lastChapter + ":" + last;
  else if (first !== last) numbers += "-" + last;
  return { book, numbers, chapter, first, lastChapter, last, count };
}

export function sourceFor(row) {
  const p = portions.find(p => p.id === row.parasha_id);
  const [id, chapter] = (row.target_id || "").split(":");
  const book = row.target_kind === "tanach" ? tanach.find(b => b.id === id)?.title_en :
    row.target_kind === "haftarah" ? p?.haftBook : p?.bookName;
  const ref = parseReference(row.verse_ref, book, chapter);
  return { book: ref?.book || book, numbers: ref?.numbers || chapter || "", ref };
}

export function validForPortion(ref, p) {
  const [a,b] = p.start.split(":").map(Number);
  const [c,d] = p.end.split(":").map(Number);
  return ref && ref.book === p.bookName &&
    (ref.chapter > a || (ref.chapter === a && ref.first >= b)) &&
    (ref.lastChapter < c || (ref.lastChapter === c && ref.last <= d));
}
