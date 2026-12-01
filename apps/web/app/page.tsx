import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUpRight, CalendarDays, MapPin, ShieldCheck } from "lucide-react";
import { redirect } from "next/navigation";
import { legacyStudioHref, sampleHref } from "./journey-routes";
import { JourneyHeader, PhotoCredit } from "./public-shell";
import { SamplePreview } from "./sample-preview";

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const legacy = legacyStudioHref(await searchParams);
  if (legacy) redirect(legacy);

  return <div className="journey-page">
    <a className="skip-link" href="#journey">Skip to main content</a>
    <JourneyHeader />
    <main id="journey">
      <section className="shell journey-hero" aria-labelledby="journey-title">
        <div className="journey-hero-copy">
          <h1 id="journey-title">Plan the trip you actually want to take.</h1>
          <p>Build each day around the places you want to go and the plans you’ve already booked. See what fits before you set out.</p>
          <div className="journey-actions">
            <Link className="button primary journey-main-action" href="/plan">Plan your journey <ArrowUpRight size={18} aria-hidden="true" /></Link>
            <a className="journey-text-link" href="#sample">Explore a sample <ArrowDown size={15} aria-hidden="true" /></a>
          </div>
        </div>
        <div className="journey-hero-photo">
          <Image src="/lisbon.webp" alt="Alfama rooftops overlooking the Tagus River in Lisbon" fill preload sizes="(max-width: 760px) 100vw, 80vw" />
        </div>
        <Link href={sampleHref("lisbon")} className="hero-sample">
          <Image src="/places/lisbon-tower.webp" alt="" width={90} height={96} /><small>Sample itinerary</small>
          <strong>Two days in Lisbon</strong>
          <span>View places and day plans <ArrowRight size={15} aria-hidden="true" /></span>
        </Link>
      </section>
      <section className="journey-steps" aria-labelledby="journey-steps-heading">
        <div className="shell">
          <h2 id="journey-steps-heading">How it works</h2>
          <ol>
            <li><CalendarDays size={21} aria-hidden="true" /><div><strong>Choose dates and destinations</strong><small>Start from a brief, a file, or a blank trip.</small></div></li>
            <li><MapPin size={21} aria-hidden="true" /><div><strong>Arrange places and commitments</strong><small>See each day alongside its map.</small></div></li>
            <li><ShieldCheck size={21} aria-hidden="true" /><div><strong>Review the schedule</strong><small>Check conflicts and approve suggested changes.</small></div></li>
          </ol>
        </div>
      </section>
      <section id="sample" className="journey-sample-section" aria-labelledby="sample-heading">
        <div className="shell journey-sample">
          <div>
            <h2 id="sample-heading">See how a day comes together.</h2>
            <p>Explore a Lisbon sample in the planner. Pick a day or select a place to see it on the map.</p>
          </div>
          <SamplePreview />
        </div>
      </section>
      <section className="shell journey-chengdu" aria-labelledby="chengdu-heading">
        <div className="journey-chengdu-photo"><Image src="/chengdu.jpg" alt="Anshun Bridge lit above the river at night" fill sizes="(max-width: 760px) 100vw, 620px" /></div>
        <div>
          <h2 id="chengdu-heading">Make room for the plans you can’t move.</h2>
          <p>In the Chengdu sample, an evening show is locked in. See how a fixed commitment sits alongside the rest of the itinerary.</p>
          <Link className="journey-text-link" href={sampleHref("chengdu")}>Explore Chengdu <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
      </section>
    </main>
    <footer className="journey-footer"><div className="shell">
      <span>TripWeave</span><small><PhotoCredit city="lisbon" /> · <PhotoCredit city="chengdu" /> · <Link href="/photography">Place photography</Link></small>
    </div></footer>
  </div>;
}
