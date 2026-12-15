import type { MetadataRoute } from "next";
import { journeyGuides } from "./journey-guides";
import { siteUrl } from "./site-url";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const pages = ["/", "/explore", "/plan", "/photography", "/samples/lisbon", "/samples/chengdu",
    ...journeyGuides.map(guide => `/explore/trips/${guide.slug}`)];
  return pages.map(path => ({ url: base + path }));
}
