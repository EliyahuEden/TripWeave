import type { Metadata } from "next";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/newsreader";
import "./studio.css";
import "./journey.css";
import "./atlas.css";
import "./atlas-edition.css";

export const metadata: Metadata = {
  title: "TripWeave | Trip planning studio",
  description: "Organize the places, dates, and details of your next trip.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
