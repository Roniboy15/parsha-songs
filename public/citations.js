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

export function previewPortions(portions, selected, value) {
  const matches = new Set();
  for (const part of splitInput(value)) {
    const m=part.match(/^(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/);
    if (!m) continue;
    const start = m[1]+":"+m[2], end = (m[3]||m[1])+":"+(m[4]||m[2]);
    for (const p of sectionsOf(portions,selected.bookName,start,end)) matches.add(p);
  }
  return [...matches];
}
