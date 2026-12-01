import Link from "next/link";
import { BookOpen, CalendarDays, ChevronRight, CircleAlert, Clock3, Compass, GitCompareArrows, History, LayoutGrid, Luggage, Mountain, Plus, Route, Settings, Sparkles, Ticket, Users, Wallet } from "lucide-react";
import type { ReactNode } from "react";

const primary = [
  { label: "My trips", href: "/trips", key: "trips", icon: Luggage },
  { label: "Create trip", href: "/plan", key: "plan", icon: Plus },
  { label: "Explore", href: "/explore", key: "explore", icon: Compass },
];

const tripLinks = [
  { label: "Trip overview", path: "overview", icon: LayoutGrid },
  { label: "Route & stages", path: "stages", icon: Route },
  { label: "Itinerary studio", path: "studio", icon: CalendarDays },
  { label: "AI planning", path: "planning", icon: Sparkles },
  { label: "Trip alternatives", path: "alternatives", icon: GitCompareArrows },
  { label: "Schedule check", path: "conflicts", icon: CircleAlert },
  { label: "Commitments", path: "commitments", icon: Ticket },
  { label: "People & sharing", path: "sharing", icon: Users },
  { label: "Journey history", path: "history", icon: History },
  { label: "Budget", path: "budget", icon: Wallet },
  { label: "Trip mode", path: "today", icon: Clock3 },
];

export function AtlasRail({ active, tripId, canManage = true, isOwner = true }: {
  active?: string; tripId?: string; canManage?: boolean; isOwner?: boolean;
}) {
  const base = tripId ? "/trips/" + encodeURIComponent(tripId) + "/" : "";
  return <aside className="atlas-rail">
    <Link className="atlas-brand" href="/" aria-label="TripWeave home"><Mountain size={25} strokeWidth={1.55} />TripWeave</Link>
    <nav className="atlas-primary" aria-label="Workspace">
      {primary.map(({ label, href, key, icon: Icon }) => <Link key={key} href={href}
        aria-current={active === key ? "page" : undefined}><Icon size={17} aria-hidden="true" />{label}</Link>)}
    </nav>
    {tripId && <nav className="atlas-trip-links" aria-label="Trip workspace">
      {tripLinks.filter(({ path }) => (isOwner || path !== "sharing") && (canManage || !["history", "budget"].includes(path)))
        .map(({ label, path, icon: Icon }) => <Link key={path} href={base + path}
          aria-current={active === path ? "page" : undefined}><Icon size={16} aria-hidden="true" />{label}</Link>)}
    </nav>}
    <div className="atlas-utility">
      <Link className="credit-link" href="/photography">Photography</Link>
      <Link href="/settings" aria-current={active === "settings" ? "page" : undefined}><Settings size={17} aria-hidden="true" />Settings</Link>
    </div>
  </aside>;
}

export function AtlasPage({ active, tripId, canManage, isOwner, children }: {
  active?: string; tripId?: string; canManage?: boolean; isOwner?: boolean; children: ReactNode;
}) {
  return <div className="atlas-frame" data-view={active}>
    <a className="skip-link" href="#atlas-content">Skip to main content</a>
    <AtlasRail active={active} tripId={tripId} canManage={canManage} isOwner={isOwner} />
    <main className="atlas-body atlas-page" id="atlas-content">{children}</main>
  </div>;
}

export function AtlasBreadcrumb({ children, tripName }: { children: ReactNode; tripName?: string }) {
  return <div className="atlas-breadcrumb">
    <Link href="/trips"><BookOpen size={15} aria-hidden="true" /> My trips</Link>
    {tripName && <><ChevronRight size={13} aria-hidden="true" /><span>{tripName}</span></>}
    <ChevronRight size={13} aria-hidden="true" /><span>{children}</span>
  </div>;
}

export function atlasCity(destinations: string[]) {
  return destinations.some(city => /^lisbon(?:, portugal)?$/i.test(city)) ? "lisbon" :
    destinations.some(city => /^chengdu(?:, china)?$/i.test(city)) ? "chengdu" : null;
}
