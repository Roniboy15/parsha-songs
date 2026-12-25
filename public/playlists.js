export const services={spotify:"Spotify",apple:"Apple Music",youtube:"YouTube"};

export function playlistUrl(service,value) {
  let url;
  try {url=new URL(value);} catch {return null;}
  if (url.protocol!=="https:" || url.username || url.password || url.port) return null;
  const {hostname:host,pathname:path}=url;
  if(service==="spotify" && host==="open.spotify.com") {
    const id=path.match(/^\/(?:intl-[a-z-]+\/)?playlist\/([a-zA-Z0-9]{22})\/?$/)?.[1];
    if (id) return "https://open.spotify.com/playlist/"+id;
  }
  if(service==="apple" && host==="music.apple.com" &&
     /^\/(?:[a-z]{2}\/)?playlist\/(?:[^/]+\/)?pl[.-][\w.-]+\/?$/i.test(path)) return url.origin+path;
  if(service==="youtube" && /^(?:(?:www|m|music)\.)?youtube\.com$/.test(host) &&
      ["/playlist","/watch"].includes(path)) {
    const id=url.searchParams.get("list");
    if (/^[\w-]{10,100}$/.test(id || "")) return "https://www.youtube.com/playlist?list="+id;
  }
  return null;
}
