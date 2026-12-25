// Use only Wikidata structured names (CC0), with Hebrew category membership
// as a discovery index. No artist searches or visitor data leave the site.
import {writeFile} from "node:fs/promises";
import {setTimeout as pause} from "node:timers/promises";

const categories=[
  "זמרים חסידיים","זמרים חסידיים אמריקאים","זמרים חסידיים ישראלים",
  "מלחיני מוזיקה חסידית","מלחיני מוזיקה יהודית",'מוזיקאים וזמרים חסידי חב"ד',
  "להקות חסידיות","זמרי מוזיקה יהודית","זמרי מוזיקה יהודית עכשווית"
];
async function api(host,params) {
  const url="https://"+host+"/w/api.php?"+new URLSearchParams({format:"json",...params});
  await pause(650);
  const response=await fetch(url,{headers:{"User-Agent":"ParashaSongs/1.0 (https://parasha-songs.com) artist-directory"},signal:AbortSignal.timeout(30000)});
  if (!response.ok) throw Error("Wikimedia HTTP "+response.status);
  const data=await response.json();
  if (data.error) throw Error(data.error.info);
  return data;
}
const ids=new Set();
for(const name of categories) {
  let cursor={};
  do {
    const data=await api("he.wikipedia.org",{action:"query",generator:"categorymembers",gcmtitle:"Category:"+name,
      gcmnamespace:0,gcmlimit:500,prop:"pageprops",ppprop:"wikibase_item",...cursor});
    for(const page of Object.values(data.query?.pages || {})) {
      const id=page.pageprops?.wikibase_item;
      if (/^Q[0-9]+$/.test(id)) ids.add(id);
    }
    cursor=data.continue;
  } while(cursor);
  console.log(name,ids.size);
}
const all=[...ids].sort();
const rows=[];
for(let i=0;i<all.length;i+=45) {
  const data=await api("www.wikidata.org",{action:"wbgetentities",ids:all.slice(i,i+45).join("|"),
    props:"labels",languages:"en|he"});
  for(const {id,labels} of Object.values(data.entities)) {
    const names=["en","he"].map(lang=>labels?.[lang]?.value?.trim()).filter((v,i)=>v && v.length<=100 &&
      !/[<>\r\n]/.test(v) && (i ? /[א-ת]/ : /^[^א-ת]*[a-z]/i).test(v));
    if (names.length) rows.push([id,...names]);
  }
}
if (rows.length<80) throw new Error("Unexpectedly few records, previous directory kept");
const out=rows.sort(([a],[b])=>a.localeCompare(b)).map(row=>"  "+JSON.stringify(row)).join(",\n");
await writeFile(new URL("../public/artist-directory.js",import.meta.url),
  "// Wikidata (CC0). Each row starts with its source ID. Refresh via scripts/import-artists.mjs.\nexport default [\n"+out+"\n];\n");
console.log(rows.length,"artists,",rows.filter(r=>r.length===3).length,"paired names");
