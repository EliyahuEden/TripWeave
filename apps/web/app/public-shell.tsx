import Link from "next/link";
import { ArrowUpRight, Route } from "lucide-react";

export function JourneyHeader() {
  return <header className="site-header journey-header">
    <div className="shell topbar">
      <Link className="brand" href="/" aria-label="TripWeave home"><span><Route size={22} aria-hidden="true" /></span>TripWeave</Link>
      <nav className="journey-nav" aria-label="Main navigation">
        <Link className="button quiet" href="/trips">My trips</Link>
        <Link className="button quiet" href="/explore">Explore</Link>
        <Link className="button secondary public-sign-in" href="/sign-in">Sign in</Link>
        <Link className="button primary" href="/plan">Plan a trip <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </nav>
    </div>
  </header>;
}

export function PhotoCredit({ city }: { city: "lisbon" | "chengdu" }) {
  return city === "lisbon" ? <>
    <a href="https://commons.wikimedia.org/wiki/File:View_across_Alfama_from_the_Miradouro_de_Santa_Luzia_02.jpg">Lisbon photo by Simon Burchell</a>
    {" · "}<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>{" · resized and cropped"}
  </> : <a href="https://commons.wikimedia.org/wiki/File:Anshun_Bridge_at_night.jpg">Chengdu photo by Travel Coffee Book · CC0</a>;
}
