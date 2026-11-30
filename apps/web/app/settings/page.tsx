import { AtlasPage, AtlasBreadcrumb } from "../atlas-shell";
import { TravelSettings } from "./travel-settings";

export default function SettingsPage() {
  return <AtlasPage active="settings">
    <AtlasBreadcrumb>Settings</AtlasBreadcrumb>
    <header className="atlas-page-heading">
      <h1>Settings &amp; account</h1>
      <p>Manage your profile and default travel preferences.</p>
    </header>
    <TravelSettings />
  </AtlasPage>;
}
