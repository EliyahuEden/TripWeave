import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MapPin, Utensils } from "lucide-react";
import { AtlasPage } from "../../../atlas-shell";
import { DestinationPhotoCredit } from "../../../destination-picture";
import { localDestinationPhoto } from "../../../destination-photos";
import { exploreGuides, guideCity, guideSource } from "../../../journey-guides";
import { CopyGuide } from "./copy-guide";

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = exploreGuides.find(item => item.slug === slug);
  if (!guide) notFound();
  const city = guideCity(guide);
  const photo = localDestinationPhoto(city.name);
  return <AtlasPage active="explore">
    <Link className="guide-back" href="/explore"><ArrowLeft size={16} aria-hidden="true" /> Explore trips</Link>
    <header className="guide-header">
      {photo && <img src={photo.src} alt="" />}
      <div><p>{city.name}, {city.country} · {guide.days.length} days</p><h1>{guide.title}</h1><p>{guide.description}</p>
        <CopyGuide slug={guide.slug} /></div>
    </header>
    <DestinationPhotoCredit photo={photo} />
    <div className="guide-days">
      {guide.days.map((day, index) => <section key={day.area}>
        <h2>Day {index + 1} · {day.area}</h2>
        <ol>{day.visits.map(visit => <li key={visit}><MapPin size={17} aria-hidden="true" />{visit}</li>)}</ol>
        <dl><div><dt><Utensils size={16} aria-hidden="true" /> Lunch</dt><dd>{day.lunch}</dd></div>
          <div><dt><Utensils size={16} aria-hidden="true" /> Dinner</dt><dd>{day.dinner}</dd></div></dl>
      </section>)}
    </div>
    <a className="guide-back" href={guideSource(guide)} target="_blank" rel="noreferrer">Destination guide</a>
  </AtlasPage>;
}
