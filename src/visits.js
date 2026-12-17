import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { readFileSync } from "node:fs";
import { Reader } from "mmdb-lib";

const geo = new Reader(readFileSync(new URL(import.meta.resolve("@ip-location-db/geo-asn-country-mmdb/geo-asn-country.mmdb"))));
const secret = process.env.VISIT_SECRET || process.env.SESSION_SECRET || randomBytes(32);
const day = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Zurich"});
const anonymous = ip => "h:"+createHmac("sha256",secret).update("visit\0"+ip).digest("hex").slice(0,40);

export function countryOf(ip) {
  if (!isIP(ip)) return null;
  const code=geo.get(ip)?.country_code;
  return /^[A-Z]{2}$/.test(code || "") && code!=="XX" ? code : null;
}

export function deviceOf(ua="") {
  if (!ua) return "unknown";
  if (/bot|crawler|spider|headless|preview|curl|wget|monitor|facebookexternalhit|^render\//i.test(ua)) return "bot";
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return "tablet";
  if (/Mobile|iPhone|Android/i.test(ua)) return "mobile";
  if (/Windows|Macintosh|X11|Linux|CrOS/i.test(ua)) return "desktop";
  return "unknown";
}

export function clientAddress(req) {
  // Use the same Render edge address for statistics and form limits.
  const cf=process.env.RENDER && req.get("cf-connecting-ip");
  const ip=cf && isIP(cf) ? cf : req.ip || "";
  return ip.replace(/^::ffff:(?=\d+\.)/i,"");
}

export function visitData(req) {
  const ip=clientAddress(req);
  const edge=process.env.RENDER && req.get("cf-ipcountry");
  const country=/^[A-Z]{2}$/.test(edge || "") && edge!=="XX" ? edge : countryOf(ip);
  const entry=["portions","search"].includes(req.query.view) ? req.query.view : req.query.p ? "portion" : "home";
  return [isIP(ip)?anonymous(ip):"unknown",country,deviceOf(req.get("user-agent")),entry];
}

export function visitReport(rows, days, now=new Date()) {
  const last=day.format(now);
  const dates=new Map();
  for (let n=days-1;n>=0;n--) {
    const date=new Date(Date.parse(last)-n*86400000).toISOString().slice(0,10);
    dates.set(date,0);
  }
  const countries=new Map(), devices=new Map(), entries=new Map(), unique=new Set();
  const add=(counts,key,n)=>counts.set(key,(counts.get(key)||0)+n);
  let views=0;
  for (const row of rows) {
    const date=day.format(new Date(Number(row.hour)*3600000));
    if (!dates.has(date)) continue;
    const count=Number(row.n);
    // Decode legacy entries in memory. Never return individual visitor records.
    const ip=String(row.ip || "").trim().replace(/^::ffff:(?=\d+\.)/i,"");
    if (ip && ip!=="unknown") unique.add(isIP(ip)?anonymous(ip):ip);
    add(countries,row.country || countryOf(ip) || "unknown",count);
    add(devices,row.device || deviceOf(row.agent),count);
    add(entries,row.entry || "unknown",count);
    add(dates,date,count);
    views+=count;
  }
  const breakdown=map=>[...map].sort((a,b)=>b[1]-a[1]).map(([key,count])=>({key,count}));
  return {days,views,unique:unique.size,daily:[...dates].map(([date,count])=>({date,count})),
    countries:breakdown(countries),devices:breakdown(devices),entries:breakdown(entries)};
}
