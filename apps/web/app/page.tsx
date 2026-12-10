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
    <div className="landing-preloader" aria-hidden="true"><span>TripWeave</span></div>
    <a className="skip-link" href="#journey">Skip to main content</a>
    <JourneyHeader />
    <main id="journey">
      <section className="landing-hero" aria-labelledby="journey-title">
        <div className="landing-hero-inner shell">
          <div className="landing-copy">
            <h1 id="journey-title"><span className="reveal" style={{ "--i": 0 } as React.CSSProperties}>The world is</span> <span className="reveal" style={{ "--i": 1 } as React.CSSProperties}>yours to <em>explore.</em></span></h1>
            <div className="landing-foot">
              <p className="reveal" style={{ "--i": 2 } as React.CSSProperties}>Start with a place you want to go. Turn it into a trip with AI, a map, and an itinerary you can make your own.</p>
              <div className="landing-actions reveal" style={{ "--i": 3 } as React.CSSProperties}>
                <Link className="button primary" href="/plan">Start planning <ArrowUpRight size={18} aria-hidden="true" /></Link>
                <Link className="landing-demo-link" href="/explore">Explore trips <Compass size={16} aria-hidden="true" /></Link>
              </div>
            </div>
          </div>
          <LandingGlobe />
        </div>
      </section>
    </main>
  </div>;
}
