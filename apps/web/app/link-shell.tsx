import Link from "next/link";
import { Route } from "lucide-react";
import type { ReactNode } from "react";

export function LinkShell({ children }: { children: ReactNode }) {
  return <>
    <header className="site-header"><div className="shell topbar">
      <Link className="brand" href="/"><span><Route size={21} /></span>TripWeave</Link>
    </div></header>
    <main className="shell link-workspace">{children}</main>
  </>;
}

export function watchLinkChange() {
  const reload = () => window.location.reload();
  window.addEventListener("hashchange", reload);
  return () => window.removeEventListener("hashchange", reload);
}

export function linkToken() {
  const value = window.location.hash.slice(1);
  return /^[0-9a-f]{64}$/.test(value) ? value : null;
}
