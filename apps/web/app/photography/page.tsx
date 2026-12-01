import { AtlasPage } from "../atlas-shell";
import { PhotoCredit } from "../public-shell";
import { placePhotographs } from "../place-photography";

export default function PhotographyPage() {
  return <AtlasPage><header className="atlas-page-heading"><h1>Photography</h1>
    <p>Destination and place photographs are resized and cropped for the travel atlas.</p></header>
    <section className="atlas-panel"><h2>Place photographs</h2><ul className="photo-sources">{placePhotographs.map(photo =>
      <li key={photo.src}><a href={photo.file}>{photo.name}</a> · {photo.author} · <a href={photo.url}>{photo.license}</a></li>)}</ul>
    <h2>City photographs</h2><p><PhotoCredit city="lisbon" /></p><p><PhotoCredit city="chengdu" /></p></section></AtlasPage>;
}
