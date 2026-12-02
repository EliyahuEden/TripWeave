"use client";

import { Columns3, Expand, Minimize, PanelLeft } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export type StudioView = "all" | "assistant" | "list" | "map";
type Pane = Exclude<StudioView, "all">;
const names: Record<Pane, string> = { assistant: "Assistant", list: "Itinerary", map: "Map" };
const panes: Pane[] = ["assistant", "list", "map"];

export function StudioLayout({ view, onView, assistant, itinerary, map }: {
  view: StudioView; onView: (view: StudioView) => void; assistant?: ReactNode; itinerary: ReactNode; map: ReactNode;
}) {
  const [split, setSplit] = useState({ assistant: 26, list: 27 });
  const [hidden, setHidden] = useState<Pane[]>([]);
  const [full, setFull] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const fullButton = useRef<HTMLButtonElement>(null);
  const available = panes.filter(pane => pane !== "assistant" || assistant);
  const active = view === "assistant" && !assistant ? "all" : view;
  const visible = available.filter(pane => !hidden.includes(pane));
  const balanced = visible.length < 1 ? available : visible;
  const desktopPanes = full ? ["map"] : active === "all" ? balanced : [active];
  const canResize = !full && active === "all" && desktopPanes.length === 3;
  const drag = useRef<{ pane: "assistant" | "list"; x: number; width: number; value: number } | null>(null);

  useEffect(() => {
    if (!full) return;
    fullButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFull(false);
        fullButton.current?.focus();
      } else if (event.key === "Tab") {
        const candidates = Array.from(root.current?.querySelectorAll<HTMLElement>("button:not(:disabled), select:not(:disabled), a[href], summary") ?? [])
          .filter(element => element.getClientRects().length > 0);
        const first = candidates[0];
        const last = candidates.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [full]);

  function resize(pane: "assistant" | "list", width: number) {
    setSplit(previous => {
      const other = pane === "assistant" ? previous.list : previous.assistant;
      return { ...previous, [pane]: Math.min(73 - other, Math.max(21, width)) };
    });
  }

  function separator(pane: "assistant" | "list") {
    if (!canResize) return null;
    const max = 73 - (pane === "assistant" ? split.list : split.assistant);
    return <div className="studio-splitter" role="separator" aria-label={`Resize ${names[pane]} panel`}
      aria-orientation="vertical" aria-valuemin={21} aria-valuemax={max} aria-valuenow={split[pane]} tabIndex={0}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        const width = container.current?.clientWidth;
        if (!width) return;
        drag.current = { pane, x: event.clientX, width, value: split[pane] };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={event => {
        const moving = drag.current;
        if (moving?.pane === pane) resize(pane, Math.round(moving.value + (event.clientX - moving.x) * 100 / moving.width));
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={event => {
        const next = { ArrowLeft: split[pane] - 2, ArrowRight: split[pane] + 2, Home: 21, End: max }[event.key];
        if (next !== undefined) { event.preventDefault(); resize(pane, next); }
      }} />;
  }

  return <div ref={root} className="signature-studio" data-view={active} data-full-map={full || undefined}
    role={full ? "dialog" : undefined} aria-modal={full || undefined} aria-label={full ? "Full-screen itinerary map" : undefined}>
    <div className="signature-toolbar">
      <div className="signature-modes" role="group" aria-label="Workspace layout">
        <button className="button quiet" type="button" aria-pressed={active === "all"} onClick={() => onView("all")}><Columns3 size={15} aria-hidden="true" /> Workspace</button>
        {available.map(pane => <button className="button quiet" type="button" aria-pressed={active === pane} key={pane}
          onClick={() => onView(pane)}>{names[pane]} focus</button>)}
      </div>
      <div className="studio-view-switch" role="group" aria-label="Studio view">
        <button type="button" aria-pressed={active === "all" || active === "list"} onClick={() => onView("all")}>List</button>
        {assistant && <button type="button" aria-pressed={active === "assistant"} onClick={() => onView("assistant")}>AI</button>}
        <button type="button" aria-pressed={active === "map"} onClick={() => onView("map")}>Map</button>
      </div>
      <details className="signature-panels">
        <summary><PanelLeft size={15} aria-hidden="true" /> Panels</summary>
        <div>{available.map(pane => <label key={pane}><input type="checkbox" checked={!hidden.includes(pane)}
          disabled={visible.length === 1 && !hidden.includes(pane)} onChange={event => {
            onView("all");
            setHidden(current => event.target.checked ? current.filter(item => item !== pane) : [...current, pane]);
          }} />{names[pane]}</label>)}</div>
      </details>
      <button ref={fullButton} className="button quiet signature-full" type="button" onClick={() => setFull(value => !value)}>
        {full ? <Minimize size={16} aria-hidden="true" /> : <Expand size={16} aria-hidden="true" />}
        {full ? "Exit full-screen map" : "Full-screen map"}
      </button>
    </div>
    <div ref={container} className="studio-columns signature-columns" data-columns={desktopPanes.length}
      data-resizable={canResize || undefined} style={{
        "--assistant-width": split.assistant + "%", "--itinerary-width": split.list + "%",
      } as CSSProperties}>
      {assistant && <aside className="signature-pane signature-assistant" aria-label="AI travel assistant" data-desktop-hidden={!desktopPanes.includes("assistant") || undefined}>{assistant}</aside>}
      {separator("assistant")}
      <section className="signature-pane signature-itinerary" aria-label="Itinerary editor" data-desktop-hidden={!desktopPanes.includes("list") || undefined}>{itinerary}</section>
      {separator("list")}
      <section className="signature-pane signature-map" aria-label="Interactive map" data-desktop-hidden={!desktopPanes.includes("map") || undefined}>
        {map}
      </section>
    </div>
  </div>;
}
