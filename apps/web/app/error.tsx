"use client";

import Link from "next/link";

/** What a page shows when it fails while drawing: a way to retry and a way back to the trips. */
export default function ErrorPage({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <main className="shell link-workspace">
    <section className="route-state" aria-labelledby="page-error">
      <h1 id="page-error">Something went wrong</h1>
      <p>Your trips are safe. Try again, or go back to your trips.</p>
      <div className="journey-actions">
        <button type="button" className="button primary" onClick={() => retry()}>Try again</button>
        <Link className="button secondary" href="/trips">My trips</Link>
      </div>
    </section>
  </main>;
}
