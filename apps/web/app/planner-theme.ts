import { Compass, Leaf, MapPin, Plane, Shapes, ShoppingBag, TentTree, TrainFront, Utensils } from "lucide-react";
import type { Category } from "./types";

/** Category icons shared by the itinerary studio and the draft planner. */
export const categoryIcons: Record<Category, typeof Compass> = { Sightseeing: Compass, Food: Utensils, Nature: Leaf, Culture: Shapes,
  Stay: TentTree, Other: MapPin, Shopping: ShoppingBag, Airport: Plane, "Train station": TrainFront };

/** Day colours shared by the overview, day chips and map markers. */
export const dayPalette = ["#2f6bed", "#0ea5e9", "#14b8a6", "#22a55a", "#84a516", "#8b5cf6", "#e7841b", "#db2777"];
export const dayColor = (index: number) => dayPalette[index % dayPalette.length];
