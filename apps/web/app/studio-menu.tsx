"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import {
  CalendarDays, CircleAlert, Clock3, Compass, GitCompareArrows, History, LayoutGrid, Luggage, Menu, Plus, Route, Settings,
  Sparkles, Ticket, UserRound, Users, Wallet,
} from "lucide-react";

const workspace = [
  { label: "My trips", href: "/trips", icon: Luggage },
  { label: "Plan a trip", href: "/plan", icon: Plus },
  { label: "Explore", href: "/explore", icon: Compass },
];

const tripLinks = [
  { label: "Trip overview", path: "overview", icon: LayoutGrid },
  { label: "Route & stages", path: "stages", icon: Route },
  { label: "AI planning", path: "planning", icon: Sparkles },
  { label: "Trip alternatives", path: "alternatives", icon: GitCompareArrows },
  { label: "Schedule check", path: "conflicts", icon: CircleAlert },
  { label: "Commitments", path: "commitments", icon: Ticket },
  { label: "People & sharing", path: "sharing", icon: Users },
  { label: "Journey history", path: "history", icon: History },
  { label: "Budget", path: "budget", icon: Wallet },
  { label: "Trip mode", path: "today", icon: Clock3 },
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
        {tripLinks.filter(({ path }) => canManage || !["history", "budget"].includes(path)).map(({ label, path, icon: Icon }) =>
          <Link key={path} href={base + path}><Icon size={16} aria-hidden="true" />{label}</Link>)}
      </nav>}
      {children}
      <nav aria-label="Account">
        <Link href="/account"><UserRound size={16} aria-hidden="true" />Account</Link>
        <Link href="/settings"><Settings size={16} aria-hidden="true" />Settings</Link>
        <Link className="tp-menu-credit" href="/photography">Photography credits</Link>
      </nav>
    </div>
  </details>;
}
