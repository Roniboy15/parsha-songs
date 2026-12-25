import { platform } from "./platforms.js";
const paths = {
  calendar:'M6 3v4m12-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7.5 14h.1m4.4 0h.1m4.4 0h.1m-9.1 3.5h.1m4.4 0h.1',
  book:'M12 6C9 4 5 4 2 4.5v14c3-.5 7-.5 10 1.5 3-2 7-2 10-1.5v-14C19 4 15 4 12 6Zm0 0v14',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.3 5 5',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2a16 16 0 0 0 0 20 16 16 0 0 0 0-20Z',
  plus:'M5 12h14M12 5v14', close:'m6 6 12 12M6 18 18 6', check:'m4 12 5 5L20 6',
  down:'m6 9 6 6 6-6', left:'m15 6-6 6 6 6', right:'m9 6 6 6-6 6',
  share:'M12 15V3m-5 5 5-5 5 5M5 11H4v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8h-1',
  external:'M14 4h6v6m0-6-9 9m-1-8H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  marker:'m14 4 6 6-9 9-6-6 9-9ZM6 14l-3 4 3 3 4-3M3 21h11',
  music:'M9 17V5l12-2v12M9 9l12-2M9 17a3.5 2.8 0 1 1-7 0 3.5 2.8 0 0 1 7 0Zm12-2a3.5 2.8 0 1 1-7 0 3.5 2.8 0 0 1 7 0Z',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  mail:'M3 5h18v14H3z M3 6l9 7 9-7',
  flag:'M5 21V4c5-5 9 5 15 0v10c-6 5-10-5-15 0',
  play:'M6 4v16l14-8Z',
  location:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0'
};
export function icon(name, size=18) {
  let shape = '<path d="' + paths[name] + '"/>';
  if (name === "Spotify") shape = '<circle cx="12" cy="12" r="11.6" fill="#1ed760" stroke="none"/><path d="M5 9q8-2.5 14 1M6 13q6-2.2 12 .8M7 16.3q5-1.5 10 .6" stroke="#102b21"/>';
  if (name === "YouTube" || name === "YouTube Music") shape = '<rect x="0" y="4" width="24" height="16" rx="5" fill="#f20d28" stroke="none"/><path fill="white" stroke="none" d="M10 8.5v7l6-3.5Z"/>';
  return '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" class="icon '+ name +'">'+shape+'</svg>';
}

export const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
})[c]);

export function media(raw) {
  const p = platform(raw);
  return p ? { ...p, href:escape(p.url) } : {};
}

export async function api(url, data, method, timeout=16000) {
  const response = await fetch(url, {
    method: method || (data ? "POST" : "GET"),
    ...(data ? {headers:{"Content-Type":"application/json"},body:JSON.stringify(data)} : {}),
    signal: AbortSignal.timeout(timeout)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || "error"), { status: response.status, index:body.index });
  return body;
}
