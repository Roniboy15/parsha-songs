// Shared between the player and the submission handler. Keep original links
// for playback, and ignore tracking parameters only for known track formats.
export function platform(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!["https:","http:"].includes(u.protocol) || u.username || u.password) return null;
  const host = u.hostname.replace(/^www\./,"");
  const item = { url:u.href, service:null, key:u.href };
  if (host==="open.spotify.com" || host==="spotify.link") {
    item.service="Spotify";
    const id = host==="open.spotify.com" && u.pathname.match(/^\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})\/?$/)?.[1];
    if (id) {
      item.track="https://open.spotify.com/track/"+id;
      item.image="/api/cover/"+id;
    } else if (host==="spotify.link" && /^\/[\w-]+$/.test(u.pathname)) item.track="https://spotify.link"+u.pathname;
  } else if (["youtube.com","m.youtube.com","music.youtube.com","youtu.be"].includes(host)) {
    item.service=host==="music.youtube.com"?"YouTube Music":"YouTube";
    const id = host==="youtu.be" ? u.pathname.slice(1) :
      u.pathname==="/watch" ? u.searchParams.get("v") : u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1];
    if (/^[\w-]{11}$/.test(id || "")) {
      item.track="https://www.youtube.com/watch?v="+id;
      item.image="https://i.ytimg.com/vi/"+id+"/hqdefault.jpg";
    }
  } else if (host==="music.apple.com" || host==="apple.co") {
    item.service="Apple Music";
    const id = u.searchParams.get("i") || u.pathname.match(/\/song\/(?:[^/]+\/)?(\d+)\/?$/)?.[1];
    if (host==="music.apple.com" && /^\d+$/.test(id || "")) item.track="https://music.apple.com/song/"+id;
    else if (host==="apple.co" && /^\/[\w-]+$/.test(u.pathname)) item.track="https://apple.co"+u.pathname;
  } else if (host==="zingmusic.app" || host.endsWith(".zingmusic.app") || host==="jewishmusic.fm") {
    item.service="Zing";
    if (/^\/track\/\d+\/?$/.test(u.pathname)) item.key="https://zingmusic.app"+u.pathname.replace(/\/$/,"");
  }
  if (item.track) item.key=item.track;
  return item;
}

export function uniqueUrls(urls) {
  const seen = new Set();
  return urls.filter(url=>{
    const item=platform(url);
    if (!item || seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
}
export function matchingUrl(urls) {
  return urls.map(platform).find(p=>p?.track)?.track;
}
export function universalLink(urls) {
  const track = matchingUrl(urls);
  return track ? "https://musiclink.one/resolve?q="+encodeURIComponent(track) : null;
}
