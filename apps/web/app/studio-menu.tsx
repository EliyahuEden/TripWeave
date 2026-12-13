"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import {
  CalendarDays, CircleAlert, Clock3, Compass, GitCompareArrows, History, LayoutGrid, Luggage, Menu, Plus, Printer, Route, Settings,
  Ticket, Users, Wallet,
} from "lucide-react";

const workspace = [
  { label: "My trips", href: "/trips", icon: Luggage },
  { label: "Plan a trip", href: "/plan", icon: Plus },
  { label: "Explore", href: "/explore", icon: Compass },
];

// AI planning has no menu entry: the same planner is in the studio's assistant panel under "Planning tools".
const tripLinks = [
  { label: "Trip overview", path: "overview", icon: LayoutGrid },
  { label: "Trip mode", path: "today", icon: Clock3 },
  { label: "Route & stages", path: "stages", icon: Route },
  { label: "Budget", path: "budget", icon: Wallet },
];
// Folded away to keep the menu short; Commitments, Trip history and sharing also have buttons in the studio header.
const moreTripLinks = [
  { label: "Trip alternatives", path: "alternatives", icon: GitCompareArrows },
  { label: "Schedule check", path: "conflicts", icon: CircleAlert },
  { label: "Commitments", path: "commitments", icon: Ticket },
  { label: "People & sharing", path: "sharing", icon: Users },
  { label: "Trip history", path: "history", icon: History },
  { label: "Print itinerary", path: "print", icon: Printer },
];

/** The studio's single navigation menu: workspace, trip tools, other trips and account. */
export function StudioMenu({ tripId, canManage = true, children }: { tripId?: string; canManage?: boolean; children?: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: PointerEvent | KeyboardEvent) => {
      const element = menu.current;
      if (!element?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") { element.open = false; element.querySelector("summary")?.focus(); }
      } else if (!element.contains(event.target as Node)) element.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);
  const base = tripId ? "/trips/" + encodeURIComponent(tripId) + "/" : "";
  return <details className="tp-menu" ref={menu}>
    <summary aria-label="Menu" title="Menu"><Menu size={19} aria-hidden="true" /></summary>
    <div className="tp-menu-panel">
      <nav aria-label="Workspace">
        {workspace.map(({ label, href, icon: Icon }) => <Link key={href} href={href}><Icon size={16} aria-hidden="true" />{label}</Link>)}
      </nav>
      {tripId && <nav aria-label="Trip tools">
        <p>This trip</p>
        <Link href={base + "studio"} aria-current="page"><CalendarDays size={16} aria-hidden="true" />Itinerary studio</Link>
        {tripLinks.filter(({ path }) => canManage || path !== "budget").map(({ label, path, icon: Icon }) =>
          <Link key={path} href={base + path}><Icon size={16} aria-hidden="true" />{label}</Link>)}
        <details className="tp-menu-more">
          <summary>More trip tools</summary>
          {moreTripLinks.filter(({ path }) => canManage || path !== "history").map(({ label, path, icon: Icon }) =>
            <Link key={path} href={base + path}><Icon size={16} aria-hidden="true" />{label}</Link>)}
        </details>
      </nav>}
      {children}
      <nav aria-label="Account">
        {/* /account only recovers an account from an email link, so the menu goes to the profile and settings page. */}
        <Link href="/settings"><Settings size={16} aria-hidden="true" />Account & settings</Link>
        <Link className="tp-menu-credit" href="/photography">Photography credits</Link>
      </nav>
    </div>
  </details>;
}
