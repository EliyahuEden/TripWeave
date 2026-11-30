import type { Metadata } from "next";
import { SharedItinerary } from "./shared-itinerary";

export const metadata: Metadata = {
  title: "Shared itinerary | TripWeave",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function SharedPage() {
  return <SharedItinerary />;
}
