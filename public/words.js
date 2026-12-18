// Word indices span the whole passage. Keep maqaf, punctuation and spacing
// outside the buttons so even joined Hebrew words can be selected separately.
export function wordParts(verses,lang) {
  let index=0;
  return verses.map(v=>{
    const text=(lang==="he"?v.text:v.translation) || "";
    const parts=[];
    let end=0;
    for (const m of text.matchAll(/[\p{L}\p{N}][\p{M}\p{L}\p{N}]*(?:[’'״׳][\p{M}\p{L}\p{N}]+)*/gu)) {
      if (end<m.index) parts.push({text:text.slice(end,m.index)});
      parts.push({text:m[0],index:index++});
      end=m.index+m[0].length;
    }
    if (end<text.length) parts.push({text:text.slice(end)});
    return {number:v.number,parts};
  });
}

export function mergeRanges(ranges) {
  const merged=[];
  for(const [start,end] of [...ranges].sort((a,b)=>a[0]-b[0])) {
    const last=merged.at(-1);
    if (!last || start>last[1]+1) merged.push([start,end]);
    else last[1]=Math.max(last[1],end);
  }
  return merged;
}

export const marked=(ranges,i)=>ranges.some(([a,b])=>a<=i && i<=b);
