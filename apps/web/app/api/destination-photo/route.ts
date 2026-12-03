import { localDestinationPhoto, type DestinationPhoto } from "../../destination-photos";

const agent = "TripWeave/0.1 (+https://github.com/EliyahuEden/TripWeave)";
const policy = { headers: { "User-Agent": agent }, next: { revalidate: 86400 } };
const normalize = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function wiki(host: "en.wikipedia.org" | "commons.wikimedia.org", params: Record<string, string>, signal: AbortSignal) {
  const query = new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...params });
  const response = await fetch(`https://${host}/w/api.php?${query}`, { ...policy, signal });
  if (!response.ok) throw new Error("Wikimedia lookup unavailable");
  return (await response.json()).query?.pages ?? [];
}

function allowed(value: string | undefined, hosts: string[]) {
  if (!value) return false;
  try { const url = new URL(value); return url.protocol === "https:" && hosts.includes(url.hostname); }
  catch { return false; }
}

export async function GET(request: Request) {
  const label = new URL(request.url).searchParams.get("city")?.trim();
  if (!label || label.length > 120 || /[|\p{Cc}]/u.test(label)) return Response.json(null, { status: 400 });
  const local = localDestinationPhoto(label);
  if (local) return Response.json(local);
  try {
    const signal = AbortSignal.timeout(6500);
    const [city, ...qualifiers] = label.split(",").map(part => part.trim());
    const regional = qualifiers[0] ? `${city}, ${qualifiers[0]}` : city;
    const titles = Array.from(new Set([label, regional]));
    if (qualifiers.length) titles.push(city);
    const pages = await wiki("en.wikipedia.org", { titles: titles.join("|"), redirects: "1", prop: "coordinates|pageimages|pageprops|extracts",
      piprop: "name", pilicense: "free", ppprop: "disambiguation", exintro: "1", explaintext: "1", exlimit: "max" }, signal) as {
        title: string; missing?: boolean; pageimage?: string; coordinates?: unknown[]; pageprops?: Record<string, unknown>; extract?: string;
      }[];
    const candidates = pages.filter(page => !page.missing && page.pageimage && page.coordinates?.length
      && !("disambiguation" in (page.pageprops ?? {})));
    const named = candidates.find(page => page.title.toLowerCase() === label.toLowerCase())
      ?? candidates.find(page => page.title.toLowerCase() === regional.toLowerCase());
    const qualifiedCity = candidates.find(page => normalize(page.title) === normalize(city) && qualifiers.length > 0 &&
      qualifiers.filter(Boolean).every(part => ` ${normalize(page.extract ?? "")} `.includes(` ${normalize(part)} `)));
    const page = named ?? qualifiedCity ?? (!qualifiers.length && candidates.length === 1 ? candidates[0] : undefined);
    if (!page?.pageimage) return Response.json(null);
    const files = await wiki("commons.wikimedia.org", { titles: "File:" + page.pageimage, prop: "imageinfo",
      iiprop: "url|extmetadata", iiurlwidth: "800", iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl" }, signal) as {
        imageinfo?: { thumburl?: string; descriptionurl?: string; extmetadata?: Record<string, { value?: string }> }[];
      }[];
    const file = files[0]?.imageinfo?.[0];
    const artist = file?.extmetadata?.Artist?.value?.replace(/<[^>]+>/g, "").trim();
    const license = file?.extmetadata?.LicenseShortName?.value;
    const licenseUrl = file?.extmetadata?.LicenseUrl?.value?.replace(/^http:/, "https:") ??
      (license === "Public domain" ? "https://creativecommons.org/publicdomain/mark/1.0/" : undefined);
    if (!artist || !license || !/^(CC BY(?:-SA)? |CC0|Public domain)/i.test(license) || !licenseUrl ||
      !allowed(licenseUrl, ["creativecommons.org", "www.creativecommons.org"]) || !file?.thumburl ||
      !allowed(file.thumburl, ["upload.wikimedia.org", "thumb.wikimedia.org"]) ||
      !file.descriptionurl || !allowed(file.descriptionurl, ["commons.wikimedia.org"])) return Response.json(null);
    const photo: DestinationPhoto = { src: file.thumburl, artist: artist.slice(0, 200), license, licenseUrl, source: file.descriptionurl };
    return Response.json(photo, { headers: { "Cache-Control": "public,max-age=3600" } });
  } catch {
    return Response.json(null, { status: 503 });
  }
}
