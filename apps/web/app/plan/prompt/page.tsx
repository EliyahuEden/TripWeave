import type { Metadata } from "next";
import { AtlasBreadcrumb, AtlasPage } from "../../atlas-shell";
import { PromptPlanner } from "./prompt-planner";
import "./prompt.css";

export const metadata: Metadata = { title: "Plan from a prompt | TripWeave" };

export default function PromptPage() {
  return <AtlasPage active="plan">
    <AtlasBreadcrumb>Plan from a prompt</AtlasBreadcrumb>
    <PromptPlanner />
  </AtlasPage>;
}
