import { parseCitation } from "../public/citations.js";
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
    // Keep the individual intervals. Some readings skip verses or change books by custom.
    haftRanges: [reading.haft, reading.seph].flat().filter(Boolean)
      .map(({k,b,e})=>({book:k,start:b,end:e})),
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
  "ישעיה":"Isaiah", "ירמיה":"Jeremiah", jesaja: "Isaiah", tehilim: "Psalms", tehillim: "Psalms", bereschit: "Genesis"
})) aliases.set(name, book);

// Old submissions sometimes contain the opening words instead of a citation.
const incipits = [
  [/^איש את רעהו יעזרו/, "Isaiah 41:6"],
  [/^הלוא ידעת אם לא שמעת/, "Isaiah 40:28"]
];

export const torahCounts=Object.fromEntries(portions.map(p=>[p.bookName,NUM_VERSES[p.bookName]]));
export const verseCounts={...torahCounts,...Object.fromEntries(tanach.map(b=>[b.title_en,b.verses]))};

export function parseReference(raw, fallback, chapterHint) {
  let text=String(raw || "").trim().replace(/[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g, "");
  for (const [pattern, citation] of incipits) if (pattern.test(text)) text=citation;
  const ref=parseCitation(text,fallback,chapterHint,aliases,verseCounts);
  return ref && Object.hasOwn(books,ref.book) ? ref : null;
}

export function sourceFor(row) {
  const p = portions.find(p => p.id === row.parasha_id);
  const [id, chapter] = (row.target_id || "").split(":");
  if (row.target_kind==="tehilim") {
    const ref=parseReference(row.verse_ref,"Psalms",id);
    return {book:"Psalms",numbers:ref?.numbers || id,ref};
  }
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
