/** The address the app is served from, for links that leave the page (sitemap, link previews). */
export function siteUrl() {
  return (process.env.TRIPWEAVE_PUBLIC_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}
