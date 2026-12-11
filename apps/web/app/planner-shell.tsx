import Link from "next/link";
import { Compass, Luggage, Plus, Route, UserRound } from "lucide-react";
import type { ReactNode } from "react";

const links = [
  { label: "My trips", href: "/trips", key: "trips", icon: Luggage },
  { label: "Plan a trip", href: "/plan", key: "plan", icon: Plus },
  { label: "Explore", href: "/explore", key: "explore", icon: Compass },
];

/** Map-led page frame: a working panel on the left and a full-height map on the right. */
export function PlannerShell({ active, map, children, className }: {
  active: "plan" | "trips"; map: ReactNode; children: ReactNode; className?: string;
}) {
  return <div className={"tp-start" + (className ? " " + className : "")} data-view={active}>
    <a className="skip-link" href="#planner-content">Skip to main content</a>
    <div className="tp-start-panel">
      <header className="tp-start-header">
        <Link className="tp-start-logo" href="/" aria-label="TripWeave home"><Route size={22} aria-hidden="true" /><span>TripWeave</span></Link>
        <nav className="tp-start-nav" aria-label="Workspace">
          {links.map(({ label, href, key, icon: Icon }) => <Link key={key} href={href} aria-current={active === key ? "page" : undefined}>
            <Icon size={16} aria-hidden="true" />{label}</Link>)}
        </nav>
        <Link className="tp-icon-button tp-start-account" href="/settings" aria-label="Account & settings" title="Account & settings"><UserRound size={18} aria-hidden="true" /></Link>
      </header>
      <main className="tp-start-main" id="planner-content">{children}</main>
    </div>
    <div className="tp-start-map">{map}</div>
  </div>;
}
