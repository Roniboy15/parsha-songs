import { matchingUrl, platform, uniqueUrls } from "../public/platforms.js";

const cache = new Map();
const supported = new Map([
  ["spotify","Spotify"], ["apple_music","Apple Music"],
  ["youtube","YouTube"], ["youtube_music","YouTube Music"]
]);

export function matchedTracks(body) {
  const result = body?.success && body.data?.find(item=>item.type==="track");
  if (!result?.platforms) return [];
  const urls = [];
  for (const [key,service] of supported) {
    const url=result.platforms[key];
    const info=platform(url);
    if (info?.service===service && info.track && info.url.startsWith("https://")) urls.push(info.url);
  }
  return uniqueUrls(urls);
}

// Resolve only published tracks, on demand. Never send a visitor's search
// terms, contributor information or API credentials to the browser.
export async function resolvePlatforms(urls) {
  const track=matchingUrl(urls);
  if (!track || !process.env.MUSICLINK_API_KEY) return [];
  const existing=cache.get(track);
  if (existing?.expires>Date.now()) return existing.promise;
  if (cache.size>=512) cache.delete(cache.keys().next().value);
  const item={expires:Date.now()+86400000};
  item.promise=(async()=>{
    try {
      const url = new URL("https://api.musiclink.one/v2/resolve");
      url.searchParams.set("q",track);
      const response = await fetch(url, {
        headers:{Authorization:"Bearer "+process.env.MUSICLINK_API_KEY},
        signal:AbortSignal.timeout(30000), redirect:"error"
      });
      if (!response.ok) throw Error("Lookup unavailable");
      return matchedTracks(await response.json());
    } catch {
      item.expires=Date.now()+300000;
      return [];
    }
  })();
  cache.set(track,item);
  return item.promise;
}
