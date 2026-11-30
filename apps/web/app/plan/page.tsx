import Link from "next/link";
import { ArrowUpRight, CalendarRange, Compass } from "lucide-react";
import { JourneyHeader } from "../public-shell";
import { sampleHref } from "../journey-routes";

export default function PlanPage() {
  return <>
    <JourneyHeader />
    <main className="shell journey-page-main" aria-labelledby="start-title">
      <h1 id="start-title">How will you start?</h1>
      <p className="journey-intro">Open a blank itinerary or explore a sample before you make a trip of your own.</p>
      <div className="start-options">
        <section>
          <Compass size={24} aria-hidden="true" />
          <h2>Draft a Lisbon itinerary</h2>
          <p>Set your pace and must-visits. Compare drafts from the Lisbon sample catalog before adding anything to your trip.</p>
          <Link className="button primary" href="/studio?start=brief">Start a planning brief <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </section>
        <section>
          <CalendarRange size={24} aria-hidden="true" />
          <h2>Start with your destinations</h2>
          <p>Choose your dates and destinations. Add places and arrange them in the studio.</p>
          <Link className="button secondary" href="/studio?start=manual">Create a trip <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </section>
        <section>
          <Compass size={24} aria-hidden="true" />
          <h2>Explore a sample</h2>
          <p>See how days and places fit together. Open an example any time and copy it when you’re ready.</p>
          <div className="journey-actions">
            <Link className="button secondary" href={sampleHref("lisbon")}>Open Lisbon</Link>
            <Link className="button quiet" href={sampleHref("chengdu")}>Open Chengdu</Link>
          </div>
        </section>
      </div>
    </main>
  </>;
}
