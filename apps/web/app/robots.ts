import type { MetadataRoute } from "next";
import { siteUrl } from "./site-url";

// Public pages may be found; anything that belongs to a person, or is reached by a private link, may not.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/trips", "/settings", "/account", "/join", "/shared", "/studio"] },
    sitemap: siteUrl() + "/sitemap.xml",
  };
}
