import type { Metadata } from "next";
import { PrintView } from "./print-view";

export const metadata: Metadata = { title: "Printable itinerary · TripWeave", robots: { index: false } };

export default async function PrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PrintView id={id} />;
}
