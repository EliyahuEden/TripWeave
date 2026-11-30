import Link from "next/link";
import Image from "next/image";
import { Plus } from "lucide-react";
import { AtlasPage } from "../atlas-shell";
import { PhotoCredit } from "../public-shell";
import { TripLibrary } from "./trip-library";

export default function TripsPage() {
  return <AtlasPage active="trips">
    <header className="atlas-trip-header with-photo library-header">
      <Image src="/lisbon.webp" alt="" fill sizes="(max-width: 780px) 100vw, 1000px" preload />
      <div><h1 id="library-title">My trips</h1><p>Find your saved journeys and start planning the next one.</p></div>
      <Link className="button primary" href="/plan"><Plus size={17} aria-hidden="true" /> Create a journey</Link>
    </header>
    <TripLibrary />
    <p className="library-credits"><PhotoCredit city="lisbon" /></p>
  </AtlasPage>;
}
