import Link from "next/link";
import { ArrowUpRight, Compass } from "lucide-react";
import { redirect } from "next/navigation";
import { legacyStudioHref } from "./journey-routes";
import { JourneyHeader } from "./public-shell";
import { LandingGlobe } from "./landing-globe";
import "./landing.css";

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const legacy = legacyStudioHref(await searchParams);
  if (legacy) redirect(legacy);

  return <div className="journey-page travel-landing">
    <a className="skip-link" href="#journey">Skip to main content</a>
    <JourneyHeader />
    <main id="journey">
      <section className="landing-hero" aria-labelledby="journey-title">
        <div className="landing-hero-inner shell">
          <div className="landing-copy">
            <h1 id="journey-title">The world is yours to <em>explore.</em></h1>
            <p>Start with a place you want to go. Turn it into a trip with AI, a map, and an itinerary you can make your own.</p>
            <div className="landing-actions">
              <Link className="button primary" href="/plan">Start planning <ArrowUpRight size={18} aria-hidden="true" /></Link>
              <Link className="landing-demo-link" href="/explore">Explore trips <Compass size={16} aria-hidden="true" /></Link>
            </div>
          </div>
          <LandingGlobe />
        </div>
      </section>
    </main>
  </div>;
}
