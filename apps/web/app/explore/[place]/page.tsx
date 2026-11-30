import { notFound } from "next/navigation";
import { AtlasBreadcrumb, AtlasPage } from "../../atlas-shell";
import { Discovery } from "../discovery";

export default async function PlacePage({ params }: { params: Promise<{ place: string }> }) {
  const { place } = await params;
  if (!/^[a-z0-9-]{1,50}$/.test(place)) notFound();
  return <AtlasPage active="explore">
    <AtlasBreadcrumb>Place details</AtlasBreadcrumb>
    <Discovery key={place} initialPlace={place} />
  </AtlasPage>;
}
