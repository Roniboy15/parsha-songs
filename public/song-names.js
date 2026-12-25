// The first spelling stays in the original column, whichever language was entered first.
export const nameFields=["title","singer","composer"];

export function writing(value) {
  const first=value?.normalize("NFD").match(/[א-ת\p{Script=Latin}]/u)?.[0];
  return first && /[א-ת]/.test(first) ? "he" : "en";
}

export function nameVariants(song,field) {
  const primary=field==="title" ? song.song_title ?? song.title : song[field];
  return [...new Set([primary,song[field+"_alt"]].filter(Boolean))];
}

export function displayName(song,field,lang) {
  const values=nameVariants(song,field);
  const preferred=lang==="he" ? "he" : "en";
  return values.find(value=>writing(value)===preferred) || values[0] || "";
}

export function searchableNames(song) {
  return nameFields.flatMap(field=>nameVariants(song,field));
}

export function sameName(a,b,field) {
  const left=nameVariants(a,field), right=nameVariants(b,field);
  return left.length || right.length ? left.some(value=>right.includes(value)) : true;
}
