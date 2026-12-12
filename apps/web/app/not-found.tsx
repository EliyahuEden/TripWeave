import Link from "next/link";
import { AtlasPage } from "./atlas-shell";

export const metadata = { title: "Page not found | TripWeave" };

export default function NotFound() {
  return <AtlasPage>
    <section className="route-state" aria-labelledby="not-found">
      <h1 id="not-found">This page does not exist</h1>
      <p>The link may be mistyped or out of date.</p>
      <div className="journey-actions">
        <Link className="button primary" href="/trips">My trips</Link>
        <Link className="button secondary" href="/plan">Plan a trip</Link>
      </div>
    </section>
  </AtlasPage>;
}
