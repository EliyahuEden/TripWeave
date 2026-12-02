import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, CalendarRange, Compass, Sparkles, Upload } from "lucide-react";
import { AtlasPage } from "../atlas-shell";
import { PhotoCredit } from "../public-shell";
import { sampleHref } from "../journey-routes";

export default function PlanPage() {
  return <AtlasPage active="plan">
    <header className="atlas-page-heading start-heading">
      <h1>How will you start?</h1>
      <p>Choose a starting point for your itinerary.</p>
    </header>
    <div className="start-options atlas-start-options">
      <section>
        <div className="start-art"><Image src="/places/lisbon-tower.webp" alt="" fill sizes="(max-width: 700px) 100vw, 290px" /></div>
        <h2><Sparkles size={21} aria-hidden="true" /> Plan from a prompt</h2>
        <p>Describe a trip to one city or several, confirm the route, and compare drafts.</p>
        <Link className="button primary" href="/plan/prompt">Plan with AI <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </section>
      <section>
        <div className="start-art"><Image src="/chengdu.jpg" alt="" fill sizes="(max-width: 700px) 100vw, 290px" /></div>
        <h2><CalendarRange size={21} aria-hidden="true" /> Start with destinations</h2>
        <p>Choose your dates and destinations. Add places and arrange them in the studio.</p>
        <Link className="button secondary" href="/studio?start=manual">Create it myself <ArrowUpRight size={16} aria-hidden="true" /></Link>
        <Link className="button quiet" href="/plan/prompt?start=undated">Start without dates</Link>
      </section>
      <section>
        <div className="start-art start-art-icon" aria-hidden="true"><div className="import-paper"><Upload size={24} /><i /><i /><i /></div></div>
        <h2><Upload size={21} aria-hidden="true" /> Import an itinerary</h2>
        <p>Create a trip, then preview and add visits from a CSV or tab-separated itinerary.</p>
        <Link className="button secondary" href="/studio?start=import">Import visits <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </section>
      <section>
        <div className="start-art"><Image src="/lisbon.webp" alt="" fill sizes="(max-width: 700px) 100vw, 290px" /></div>
        <h2><Compass size={21} aria-hidden="true" /> Explore a sample</h2>
        <p>See how days and places fit together. Copy an example when you’re ready.</p>
        <div className="journey-actions">
          <Link className="button secondary" href={sampleHref("lisbon")}>Open Lisbon</Link>
          <Link className="button quiet" href={sampleHref("chengdu")}>Open Chengdu</Link>
        </div>
      </section>
    </div>
    <p className="library-credits"><PhotoCredit city="lisbon" /> · <PhotoCredit city="chengdu" /> · <Link href="/photography">Place photography</Link></p>
  </AtlasPage>;
}
