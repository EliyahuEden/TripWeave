"use client";

import { Columns3, Maximize2, Minimize2, PanelLeft, Scan, ScanLine, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export type StudioView = "all" | "assistant" | "list" | "map";
type Pane = Exclude<StudioView, "all">;
const names: Record<Pane, string> = { assistant: "Assistant", list: "Itinerary", map: "Map" };
const panes: Pane[] = ["assistant", "list", "map"];

export function StudioLayout({ view, onView, title, actions, assistant, assistantHead, itinerary, itineraryHead, map }: {
  view: StudioView; onView: (view: StudioView) => void;
  /** Left side of the studio title bar: brand, menu, trip name and dates. */
  title?: ReactNode;
  /** Right side of the studio title bar: trip actions. */
  actions?: ReactNode;
  assistant?: ReactNode; assistantHead?: ReactNode;
  itinerary: ReactNode; itineraryHead?: ReactNode; map: ReactNode;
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
  // Phones (the CSS below 721px) hide the map except in Map view, so it is only built once it is first shown.
  const [phone, setPhone] = useState<boolean | null>(null);
  const [mapShown, setMapShown] = useState(false);
  const mapVisible = phone === false || full || active === "map";
  if (mapVisible && phone !== null && !mapShown) setMapShown(true);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 720px)");
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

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

  function focusButton(pane: Pane) {
    const focused = active === pane;
    return <button type="button" className="tp-icon-button tp-focus-toggle" aria-label={focused ? "Workspace" : `${names[pane]} focus`}
      title={focused ? "Back to all panels" : `Show only the ${names[pane].toLowerCase()}`} onClick={() => onView(focused ? "all" : pane)}>
      {focused ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
    </button>;
  }

  return <div ref={root} className="signature-studio tp-studio" data-view={active} data-full-map={full || undefined}
    role={full ? "dialog" : undefined} aria-modal={full || undefined} aria-label={full ? "Full-screen itinerary map" : undefined}>
    {(title || actions) && <header className="tp-titlebar">
      <div className="tp-titlebar-main">{title}</div>
      <div className="tp-titlebar-actions">
        {actions}
        <details className="signature-panels tp-panels">
          <summary aria-label="Panels" title="Choose panels"><PanelLeft size={17} aria-hidden="true" /></summary>
          <div>
            <p>Panels</p>
            {available.map(pane => <label key={pane}><input type="checkbox" checked={!hidden.includes(pane)}
              disabled={visible.length === 1 && !hidden.includes(pane)} onChange={event => {
                onView("all");
                setHidden(current => event.target.checked ? current.filter(item => item !== pane) : [...current, pane]);
              }} />{names[pane]}</label>)}
            {active !== "all" && <button type="button" className="tp-menu-item" onClick={() => onView("all")}>
              <Columns3 size={15} aria-hidden="true" /> Show all panels</button>}
          </div>
        </details>
      </div>
    </header>}
    <div className="studio-view-switch tp-view-switch" role="group" aria-label="Studio view">
      <button type="button" aria-pressed={active === "all" || active === "list"} onClick={() => onView("all")}>List</button>
      {assistant && <button type="button" aria-pressed={active === "assistant"} onClick={() => onView("assistant")}>AI</button>}
      <button type="button" aria-pressed={active === "map"} onClick={() => onView("map")}>Map</button>
    </div>
    {assistant && !full && !desktopPanes.includes("assistant") && <button type="button" className="tp-ask-ai" onClick={() => {
      setHidden(current => current.filter(item => item !== "assistant"));
      onView("all");
    }}><Sparkles size={16} aria-hidden="true" /> Ask AI</button>}
    <div ref={container} className="studio-columns signature-columns tp-columns" data-columns={desktopPanes.length}
      data-resizable={canResize || undefined} style={{
        "--assistant-width": split.assistant + "%", "--itinerary-width": split.list + "%",
      } as CSSProperties}>
      {assistant && <aside className="signature-pane signature-assistant tp-pane" aria-label="AI travel assistant" data-desktop-hidden={!desktopPanes.includes("assistant") || undefined}>
        <div className="tp-pane-head tp-assistant-head">
          {assistantHead ?? <h2><Sparkles size={18} aria-hidden="true" /> AI Assistant</h2>}
          {focusButton("assistant")}
        </div>
        <div className="tp-pane-body">{assistant}</div>
      </aside>}
      {separator("assistant")}
      <section className="signature-pane signature-itinerary tp-pane" aria-label="Itinerary editor" data-desktop-hidden={!desktopPanes.includes("list") || undefined}>
        <div className="tp-pane-head tp-itinerary-head">
          {itineraryHead ?? <h2>Itinerary</h2>}
          {focusButton("list")}
        </div>
        <div className="tp-pane-body">{itinerary}</div>
      </section>
      {separator("list")}
      <section className="signature-pane signature-map tp-pane tp-map-pane" aria-label="Interactive map" data-desktop-hidden={!desktopPanes.includes("map") || undefined}>
        <div className="tp-map-corner">
          {/* No focus button here: next to "Full-screen map" it looked like a second copy of the same control. */}
          <button ref={fullButton} className="tp-icon-button signature-full" type="button" title={full ? "Exit full-screen map" : "Full-screen map"}
            aria-label={full ? "Exit full-screen map" : "Full-screen map"} onClick={() => setFull(value => !value)}>
            {full ? <ScanLine size={16} aria-hidden="true" /> : <Scan size={16} aria-hidden="true" />}
          </button>
        </div>
        {mapShown && map}
      </section>
    </div>
  </div>;
}
