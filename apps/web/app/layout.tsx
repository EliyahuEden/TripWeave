import { SessionBoundary } from "./private-session";
import type { Metadata, Viewport } from "next";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/newsreader";
import "maplibre-gl/dist/maplibre-gl.css";
import "./studio.css";
import "./journey.css";
import "./atlas.css";
import "./atlas-edition.css";
import "./signature-studio.css";
import "./travel-experience.css";
import "./planner.css";

export const metadata: Metadata = {
  title: "TripWeave | Trip planning studio",
  description: "Organize the places, dates, and details of your next trip.",
};

export const viewport: Viewport = { themeColor: "#245fd8" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // suppressHydrationWarning: the home page marks <html> with a class before paint (see page.tsx).
  return <html lang="en" suppressHydrationWarning><body><SessionBoundary />{children}</body></html>;
}
