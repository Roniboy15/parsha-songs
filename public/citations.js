// Split 45:3, 5-6, 48:16 while keeping the German form 45,3 intact.
export function splitInput(value) {
  const parts = value.trim().split(value.includes(":") ? /[;,]/ : /;/);
  let chapter;
  return parts.map(part => {
    const text = part.trim().replace(/[–—־]/g,"-");
    if (chapter && /^\d+(\s*-\s*\d+)?$/.test(text)) return chapter+":"+text;
    const numbers = [...text.matchAll(/(\d+)\s*[:.,]\s*\d+/g)];
    chapter = numbers.at(-1)?.[1];
    return text;
  });
}

const coordinate = position => {
  const [chapter,verse] = position.split(":").map(Number);
  return chapter*1000+verse;
};

export function sectionsOf(portions, book, start, end) {
  return portions.filter(p => p.bookName===book &&
    coordinate(p.start)<=coordinate(end) && coordinate(p.end)>=coordinate(start));
}

export function parseCitation(raw, fallback, chapterHint, aliases, verseCounts) {
  let ref = String(raw || "").trim().replace(/[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g, "")
    .replace(/[–—־]/g, "-").replace(/\s*\(.*?\)\s*$/, "").trim();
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
  if (!book || !first || !chapter || !last || chapter > lastChapter || lastChapter > chapter + 1) return null;
  const counts = verseCounts[book];
  if (counts && (!(first <= counts[chapter]) || !(last <= counts[lastChapter]))) return null;
  if (lastChapter === chapter && last < first) return null;
  const count = chapter === lastChapter ? last - first + 1 : (counts?.[chapter] || 0) - first + 1 + last;
  if (count > 60 || (lastChapter !== chapter && !counts)) return null;
  let numbers = chapter + ":" + first;
  if (lastChapter !== chapter) numbers += "-" + lastChapter + ":" + last;
  else if (first !== last) numbers += "-" + last;
  return { book, numbers, chapter, first, lastChapter, last, count };
}

export function previewPortions(portions, selected, value, verseCounts) {
  const matches = new Set();
  const aliases=new Map([[selected.book,selected.bookName],[selected.book_he,selected.bookName],
    [selected.bookName.toLowerCase(),selected.bookName]]);
  if (selected.book==="bereshit") aliases.set("bereschit",selected.bookName);
  for (const part of splitInput(value)) {
    const ref=parseCitation(part,selected.bookName,null,aliases,verseCounts);
    if (!ref) return [];
    const start=ref.chapter+":"+ref.first, end=ref.lastChapter+":"+ref.last;
    for (const p of sectionsOf(portions,ref.book,start,end)) matches.add(p);
  }
  return [...matches];
}

export function haftarahPortions(portions,refs) {
  return portions.filter(p=>p.haftRanges.some(range=>refs.some(ref=>ref &&
    ref.book===range.book && ref.chapter*1000+ref.first<=coordinate(range.end) &&
    ref.lastChapter*1000+ref.last>=coordinate(range.start))));
}

// Free-standing passages use the book's chapter lengths, independently of the Haftarah.
export function tanachReferences(book,value,chapterHint) {
  if (!book || !value?.trim()) return [];
  const names=[book.title_en.toLowerCase(),book.title_he,book.id];
  if (book.id==="psalms") names.push("tehillim","tehilim");
  if (book.id==="isaiah") names.push("jesaja","ישעיה");
  if (book.id==="jeremiah") names.push("jeremia","ירמיה");
  const aliases=new Map(names.map(n=>[n,book.title_en]));
  const counts={[book.title_en]:book.verses};
  const refs=new Map();
  for (const part of splitInput(value)) {
    const ref=parseCitation(part,book.title_en,chapterHint,aliases,counts);
    if (!ref) return [];
    refs.set(ref.numbers,ref);
  }
  return [...refs.values()];
}
