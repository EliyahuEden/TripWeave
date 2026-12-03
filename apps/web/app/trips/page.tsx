import Link from "next/link";
import Image from "next/image";
import { Plus } from "lucide-react";
import { AtlasPage } from "../atlas-shell";
import { TripLibrary } from "./trip-library";

export default function TripsPage() {
  return <AtlasPage active="trips">
    <header className="atlas-trip-header with-photo library-header">
      <Image src="/travel-collection.webp" alt="" fill sizes="100vw" preload />
      <div><h1 id="library-title">My trips</h1><p>Find your saved journeys and start planning the next one.</p></div>
      <Link className="button primary" href="/plan"><Plus size={17} aria-hidden="true" /> Create a journey</Link>
    </header>
    <TripLibrary />
  </AtlasPage>;
}
