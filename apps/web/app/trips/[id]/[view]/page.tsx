import { notFound } from "next/navigation";
import { tripViews } from "../../../journey-routes";
import { TripDashboard } from "./trip-dashboard";

export default async function TripPage({ params }: { params: Promise<{ id: string; view: string }> }) {
  const { id, view } = await params;
  const page = tripViews.find(value => value === view);
  if (!page || !/^[a-z0-9-]{1,80}$/.test(id)) notFound();
  return <TripDashboard key={id + "/" + page} id={id} view={page} />;
}
