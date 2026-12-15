"use client";

/** The last resort, for a failure in the page frame itself; it brings its own <html> because the layout is gone. */
export default function GlobalError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <html lang="en"><body style={{ font: "16px/1.5 system-ui", margin: "20vh auto", maxWidth: "28rem", padding: "0 1rem" }}>
    <h1>Something went wrong</h1>
    <p>Your trips are safe. Try again, or open My trips.</p>
    {/* A full page load on purpose: this screen shows when the app itself failed, so a client-side Link may not work. */}
    {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
    <p><button type="button" onClick={() => retry()}>Try again</button> <a href="/trips">My trips</a></p>
  </body></html>;
}
