import { notFound } from "next/navigation";
import Studio from "../../studio";

export function generateStaticParams() {
  return [{ city: "lisbon" }, { city: "chengdu" }];
}

export default async function SamplePage({ params }: { params: Promise<{ city: string }> }) {
  const { city } = await params;
  if (city !== "lisbon" && city !== "chengdu") notFound();
  return <Studio />;
}
