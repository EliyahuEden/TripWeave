import { destinationPresets } from "../destination-presets";
import { PromptPlanner } from "./prompt/prompt-planner";
import "./prompt/prompt.css";

export default async function PlanPage({ searchParams }: { searchParams: Promise<{ destination?: string }> }) {
  const { destination } = await searchParams;
  return <PromptPlanner structured initialDestination={destinationPresets.find(item => item.slug === destination)} />;
}
