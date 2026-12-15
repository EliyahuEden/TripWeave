import Image from "next/image";
import Link from "next/link";
import { Route } from "lucide-react";
import { PhotoCredit } from "../public-shell";
import { tripReturn } from "../journey-routes";
import { SignIn } from "./sign-in";

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const values = await searchParams;
  const next = tripReturn(typeof values.next === "string" ? values.next : null) ?? "/trips";
  return <main className="atlas-sign-in">
    <div className="sign-in-photo">
      <Image src="/lisbon.webp" alt="Lisbon seen from the Alfama district" fill sizes="(max-width: 790px) 100vw, 58vw" preload />
      <Link className="atlas-brand" href="/" aria-label="TripWeave home"><Route size={26} aria-hidden="true" />TripWeave</Link>
      <span>Lisbon, Portugal</span>
      <small><PhotoCredit city="lisbon" /></small>
    </div>
    <div className="sign-in-main">
      <div className="sign-in-content">
        <h1>Sign in</h1>
        <p>Pick up where you left off with your trips and itineraries.</p>
        <SignIn next={next} />
      </div>
    </div>
  </main>;
}
