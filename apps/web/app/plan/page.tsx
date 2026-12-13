import { cookies } from "next/headers";
import { destinationPresets } from "../destination-presets";
import { PromptPlanner } from "./prompt/prompt-planner";
import "./prompt/prompt.css";

const SESSION_COOKIES = ["tripweave_session", "__Host-tripweave_session"];

export default async function PlanPage({ searchParams }: { searchParams: Promise<{ destination?: string }> }) {
  const [{ destination }, jar] = await Promise.all([searchParams, cookies()]);
  const signedOut = !SESSION_COOKIES.some(name => jar.has(name));
  return <PromptPlanner structured signedOut={signedOut} initialDestination={destinationPresets.find(item => item.slug === destination)} />;
}
