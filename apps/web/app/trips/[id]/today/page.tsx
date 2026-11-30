import { TodayView } from "./today-view";

export default async function TodayPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ day?: string | string[] }>;
}) {
  const { id } = await params;
  const { day } = await searchParams;
  return <TodayView id={id} day={typeof day === "string" ? day : undefined} />;
}
