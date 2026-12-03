import { AtlasPage } from "../atlas-shell";
import { destinationPresets } from "../destination-presets";
import { PromptPlanner } from "./prompt/prompt-planner";
import "./prompt/prompt.css";

export default async function PlanPage({ searchParams }: { searchParams: Promise<{ destination?: string }> }) {
  const { destination } = await searchParams;
  return <AtlasPage active="plan">
    <PromptPlanner structured initialDestination={destinationPresets.find(item => item.slug === destination)} />
  </AtlasPage>;
}
