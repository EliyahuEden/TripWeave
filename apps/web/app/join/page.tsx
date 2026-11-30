import type { Metadata } from "next";
import { JoinTrip } from "./join-trip";

export const metadata: Metadata = {
  title: "Join a trip | TripWeave",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function JoinPage() {
  return <JoinTrip />;
}
