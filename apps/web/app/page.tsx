import Link from "next/link";
import { ArrowUpRight, Compass } from "lucide-react";
import { redirect } from "next/navigation";
import { legacyStudioHref } from "./journey-routes";
import { JourneyHeader } from "./public-shell";
import { destinationPresets } from "./destination-presets";
import { localDestinationPhoto } from "./destination-photos";
import { DestinationPhotoCredit } from "./destination-picture";
import { LandingHero } from "./landing-hero";
import { LandingMotion } from "./landing-motion";
import "./landing.css";

function city(slug: string) {
  const preset = destinationPresets.find(item => item.slug === slug)!;
  return { ...preset, photo: localDestinationPhoto(`${preset.name}, ${preset.country}`) };
}

// Real places with their own credited photographs.
const strip = ["lisbon", "rome", "paris", "tokyo", "new-york", "bucharest", "rio", "sydney"].map(city);
const chengdu = city("chengdu");

// The app's own sample itinerary for Chengdu (apps/api catalog), so the day shown is not invented.
const sampleDay = [
  { time: "09:00", name: "Chengdu Panda Base", note: "Leave the morning open for the panda enclosures." },
  { time: "13:30", name: "Wenshu Monastery", note: "Allow time for the temple courtyards." },
  { time: "17:00", name: "Anshun Bridge", note: "Walk along the river before dinner." },
];

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const legacy = legacyStudioHref(await searchParams);
  if (legacy) redirect(legacy);

  return <div className="journey-page travel-landing">
    {/* Marks the page before it paints, so the intro can start from its first frame; landing.css shows everything after 3 s if scripts fail. */}
    <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('lp-motion')" }} />
    <a className="skip-link" href="#journey">Skip to main content</a>
    <JourneyHeader />
    <main id="journey">
      <LandingHero />

      <section className="day-scene" aria-labelledby="day-title">
        <div className="day-pin">
          <div className="day-sky" aria-hidden="true"><span className="day-stars" /><span className="day-sun" /></div>
          <div className="day-head shell">
            <h2 id="day-title">Watch a day come together.</h2>
            <p>A sample day in {chengdu.name}. Pick a place and TripWeave builds one like it for you.</p>
          </div>
          <svg className="day-route" aria-hidden="true" focusable="false"><path /></svg>
          <div className="day-stops" role="group" aria-label={`Sample day in ${chengdu.name}`}>
            {sampleDay.map(stop => <article className="day-stop" key={stop.time}>
              <time>{stop.time}</time>
              <strong>{stop.name}</strong>
              <p>{stop.note}</p>
            </article>)}
          </div>
          <div className="day-clock" aria-hidden="true">09:00</div>
          <figure className="day-photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={chengdu.photo?.src} alt={`${chengdu.name}, ${chengdu.country}`} width={850} height={500} loading="lazy" />
            <DestinationPhotoCredit photo={chengdu.photo} />
          </figure>
        </div>
      </section>

      <section className="product-peek" aria-labelledby="peek-title">
        <div className="shell">
          <h2 id="peek-title">Plan on the map. Change it by asking.</h2>
          <p className="peek-lede">The same sample day, as TripWeave shows it: stops on a timeline, the route on the map, and the assistant proposing a change you approve first.</p>
          <div className="peek-card" role="group" aria-label="Example of the planner">
            <ol className="peek-day" aria-label="Sample day in Chengdu">
              {sampleDay.map((stop, index) => <li key={stop.time}><span className="peek-pin" aria-hidden="true">{index + 1}</span>
                <span><time>{stop.time}</time> <strong>{stop.name}</strong></span></li>)}
            </ol>
            <svg className="peek-map" viewBox="0 0 320 200" aria-hidden="true" focusable="false">
              <path d="M46 150 C 90 70, 150 140, 190 80 S 270 40, 282 52" />
              {[[46, 150], [190, 80], [282, 52]].map(([x, y], index) => <g key={index}><circle cx={x} cy={y} r="14" /><text x={x} y={y + 5} textAnchor="middle">{index + 1}</text></g>)}
            </svg>
            <div className="peek-ask">
              <p className="peek-you">“Move the bridge walk to the morning and keep the evening free.”</p>
              <p className="peek-ai"><strong>Proposed, not saved yet</strong> Anshun Bridge moves to 10:30. Nothing is booked at 17:00 any more.</p>
              <p className="peek-actions"><span>Apply changes</span><span>Keep my plan</span></p>
            </div>
          </div>
          <p><Link className="landing-demo-link" href="/samples/chengdu">See a finished sample trip <ArrowUpRight size={16} aria-hidden="true" /></Link></p>
        </div>
      </section>

      <section className="weave-cities" aria-labelledby="cities-title">
        <div className="shell">
          <h2 id="cities-title" className="weave-heading">Where to first?</h2>
          <ul className="city-strip">
            {strip.map(item => <li key={item.slug} className="city-item">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.photo?.src} alt="" width={850} height={500} loading="lazy" />
              <Link className="city-link" href={`/plan?destination=${item.slug}`}>
                <span className="city-name">{item.name}</span>
                <span className="city-meta"><span>{item.country}</span><span className="city-cta">Plan {item.name} <ArrowUpRight size={15} aria-hidden="true" /></span></span>
              </Link>
            </li>)}
          </ul>
          <p className="city-credits"><span>Photos:</span> {strip.map(item => <span key={item.slug}><strong>{item.name}</strong> <DestinationPhotoCredit photo={item.photo} /></span>)}</p>
        </div>
      </section>

      <section className="weave-final" aria-labelledby="final-title">
        <div className="final-horizon" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/globe/horizon.webp" alt="" width={2000} height={760} loading="lazy" />
        </div>
        <div className="shell">
          <h2 id="final-title">Your next trip starts with one place.</h2>
          <div className="landing-actions">
            <Link className="button primary" href="/plan">Start with a place <ArrowUpRight size={18} aria-hidden="true" /></Link>
            <Link className="landing-demo-link" href="/explore">Explore trips <Compass size={16} aria-hidden="true" /></Link>
          </div>
        </div>
      </section>
    </main>
    <LandingMotion />
  </div>;
}
