import photos from "./destination-photos.json";
import { destinationPresets } from "./destination-presets";

export type DestinationPhoto = { src: string; artist: string; license: string; licenseUrl: string; source: string };
const catalog: Record<string, DestinationPhoto> = photos;
const normalize = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
const regions: Record<string, string> = { rome: "lazio", london: "greater london", paris: "ile-de-france" };

export function localDestinationPhoto(label: string): DestinationPhoto | undefined {
  const [name, ...qualifiers] = label.split(",").map(normalize);
  const match = destinationPresets.find(city => normalize(city.name) === name
    && (!qualifiers.length || qualifiers.includes(normalize(city.country)) || (
      qualifiers.length === 1 && qualifiers[0] === regions[city.slug]
    )));
  return match && catalog[match.slug];
}
