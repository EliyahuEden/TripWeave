import type { TripPreferences } from "./types";

export const travelThemes = {
  "Christmas markets": "Christmas market",
  Nightlife: "nightclub",
  Adventure: "hiking",
  Relaxation: "spa",
  Entertainment: "theatre",
  "Scenic views": "viewpoint",
  "Day trips": "waterfall",
} as const;

export type TravelTheme = keyof typeof travelThemes;

const categoryTerms: Record<string, string> = {
  Culture: "museum", Nature: "garden", Food: "restaurant", Shopping: "market", Sightseeing: "landmark",
};

export function researchTerms(preferences: Pick<TripPreferences, "interests" | "themes"> | null | undefined) {
  const categories = (preferences?.interests ?? []).flatMap(category => categoryTerms[category] ? [categoryTerms[category]] : []);
  const themes = (preferences?.themes ?? []).map(theme => travelThemes[theme]);
  return [...new Set([...themes, ...categories])];
}
