"use client";

import { journeyGuides } from "./journey-guides";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowUpRight, Globe2, SkipForward, X } from "lucide-react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { destinationPresets, type GlobeDestination } from "./destination-presets";
import { localDestinationPhoto } from "./destination-photos";
import { DestinationPhotoCredit } from "./destination-picture";
import { raiseCurtain } from "./flight-curtain";
import type { GlobeController } from "./globe/scene";

gsap.registerPlugin(ScrollTrigger, useGSAP);

type Slug = GlobeDestination["slug"];
const photoOf = (city: GlobeDestination) => localDestinationPhoto(`${city.name}, ${city.country}`);
const planHref = (city: GlobeDestination) => `/plan?destination=${city.slug}`;
const bySlug = (slug: Slug) => destinationPresets.find(item => item.slug === slug)!;

// The best-known landmarks come first in the row; every other supported city follows.
const famous: Slug[] = ["tokyo", "paris", "new-york", "london", "rome", "cairo", "dubai", "rio", "sydney", "san-francisco"];
const cities = [...famous.map(bySlug), ...destinationPresets.filter(city => !famous.includes(city.slug))];

/**
 * The first screen: choose a place on the globe (or from the row of names), see it, and fly into the planner.
 * Without WebGL, with reduced motion or before the scene has loaded, the same choices work over a still picture.
 */
export function LandingHero() {
  const router = useRouter();
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const hoverLabel = useRef<HTMLSpanElement>(null);
  const placeLabel = useRef<HTMLSpanElement>(null);
  const nearLabels = useRef<HTMLDivElement>(null);
  const planLink = useRef<HTMLAnchorElement>(null);
  const exploreButton = useRef<HTMLButtonElement>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const globe = useRef<GlobeController | null>(null);
  const flight = useRef<{ timeline: gsap.core.Timeline; curtain?: ReturnType<typeof raiseCurtain>; href: string; landed: boolean } | null>(null);
  const chosen = useRef<Slug | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "still">("loading");
  const [selected, setSelected] = useState<GlobeDestination | null>(null);
  const [hovered, setHovered] = useState<GlobeDestination | null>(null);
  const [flying, setFlying] = useState<GlobeDestination | null>(null);
  const [calm, setCalm] = useState<boolean>();

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const read = () => setCalm(query.matches);
    read();
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);

  // The scene is built once; it calls the latest `choose` through this ref instead of being rebuilt when `choose` changes.
  const chooseRef = useRef<(city: GlobeDestination | null) => void>(() => {});
  useEffect(() => { chooseRef.current = choose; });
  // ---------------------------------------------------------------- the scene: loaded when the page is idle, drawn by GSAP's ticker
  useEffect(() => {
    const host = stage.current, box = frame.current;
    if (calm === undefined || !host || !box) return;
    const leaving = new AbortController();
    let visible = false, settledFor: Slug | null = null;
    const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the reduced-motion preference after mount, so the server and first client render match
    if (!("WebGL2RenderingContext" in window) || saveData) { setStatus("still"); return; }

    const label = (element: HTMLElement | null, slug: string | undefined) => {
      const point = slug && globe.current?.project(slug as Slug);
      if (!element || !point) return;
      element.style.transform = `translate(${point.x.toFixed(1)}px, ${point.y.toFixed(1)}px)`;
      element.style.opacity = point.visible && !flight.current ? "1" : "0";
    };
    // The few landmarks facing the viewer get a quiet name, so the globe can be read before anything is chosen.
    // Two names closer than a label's width would collide, so the farther one waits its turn.
    const nameNearest = (scene: NonNullable<typeof globe.current>) => {
      const holder = nearLabels.current;
      if (!holder) return;
      const taken = new Set([chosen.current, hoverLabel.current?.dataset.city].filter(Boolean));
      const placed: { x: number; y: number }[] = [];
      const slugs = flight.current ? [] : scene.facing(5).filter(slug => !taken.has(slug));
      for (const [index, element] of [...holder.children].entries()) {
        const span = element as HTMLElement, slug = slugs[index];
        const point = slug ? scene.project(slug) : null;
        const clear = point?.visible && placed.length < 3 && !placed.some(other => Math.abs(other.x - point.x) < 110 && Math.abs(other.y - point.y) < 26);
        span.style.opacity = clear ? "1" : "0";
        if (!clear || !point) continue;
        placed.push(point);
        if (span.dataset.city !== slug) {
          span.dataset.city = slug;
          span.firstElementChild!.textContent = destinationPresets.find(city => city.slug === slug)?.name ?? "";
        }
        span.style.transform = `translate(${point.x.toFixed(1)}px, ${point.y.toFixed(1)}px)`;
      }
    };
    const tick = (_: number, elapsed: number) => {
      const scene = globe.current;
      if (!scene || document.hidden) return;
      scene.render(elapsed / 1000);
      label(hoverLabel.current, hoverLabel.current?.dataset.city);
      label(placeLabel.current, placeLabel.current?.dataset.city);
      nameNearest(scene);
      if (settledFor !== chosen.current && scene.settled) {
        settledFor = chosen.current;
        host.dataset.facing = settledFor ?? "";
      }
    };
    const fail = () => {
      gsap.ticker.remove(tick);
      globe.current?.dispose();
      globe.current = null;
      if (!leaving.signal.aborted) setStatus("still");
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting === visible) return;
      visible = entry.isIntersecting;
      if (visible) gsap.ticker.add(tick); else gsap.ticker.remove(tick);
    });

    const start = async () => {
      try {
        const { mountGlobe } = await import("./globe/scene");
        if (leaving.signal.aborted) return;
        const scene = await mountGlobe(host, box, {
          signal: leaving.signal, still: calm,
          onHover: slug => setHovered(slug && bySlug(slug)), onSelect: slug => chooseRef.current(bySlug(slug)), onLost: fail,
        });
        if (!scene) { fail(); return; }
        globe.current = scene;
        if (chosen.current) scene.focusDestination(chosen.current);
        scene.render(0);
        observer.observe(host);
        performance.mark("globe-ready");
        setStatus("ready");
      } catch (error) {
        if (!leaving.signal.aborted) { console.warn("The 3D globe could not start; the still picture stays.", String(error)); fail(); }
      }
    };
    let cancel = () => {};
    const whenIdle = () => {
      if ("requestIdleCallback" in window) { const id = window.requestIdleCallback(() => void start(), { timeout: 1500 }); cancel = () => window.cancelIdleCallback(id); }
      else { const id = setTimeout(() => void start(), 200); cancel = () => clearTimeout(id); }
    };
    if (document.readyState === "complete") whenIdle();
    else window.addEventListener("load", whenIdle, { once: true, signal: leaving.signal });

    return () => {
      leaving.abort();
      cancel();
      observer.disconnect();
      gsap.ticker.remove(tick);
      globe.current?.dispose();
      globe.current = null;
    };
  }, [calm]);

  // Leaving in the middle of a flight by any other way (Back, a typed address): take the picture down with the page.
  useEffect(() => () => {
    const current = flight.current;
    current?.timeline.kill();
    if (!current?.landed) current?.curtain?.remove();
    flight.current = null;
  }, []);

  // As the page scrolls on, the Earth turns to Chengdu, where the next scene takes place.
  useGSAP(() => {
    if (calm !== false) return;
    ScrollTrigger.create({ trigger: root.current, start: "top top", end: "70% top", onUpdate: self => globe.current?.setScroll(self.progress) });
  }, { scope: root, dependencies: [calm], revertOnUpdate: true });

  // ---------------------------------------------------------------- choosing a place
  function choose(city: GlobeDestination | null) {
    if (flight.current) return;
    chosen.current = city?.slug ?? null;
    if (stage.current) delete stage.current.dataset.facing;
    setHovered(null);
    setSelected(city);
    globe.current?.focusDestination(chosen.current);
    // On a small screen the names can be below the Earth; bring back what the choice is about.
    if (city && frame.current && frame.current.getBoundingClientRect().top < 0) root.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth" });
  }
  /** Pointing at a name lights up and labels its landmark, so the row and the globe read as one thing. */
  function point(city: GlobeDestination | null) {
    if (!globe.current) return;
    globe.current.preview(city && city.slug);
    setHovered(city);
  }
  function explore() {
    choose(bySlug("tokyo"));
    // The button is about to be replaced by the place; keep the keyboard where the story goes on.
    requestAnimationFrame(() => planLink.current?.focus({ preventScroll: true }));
  }
  function close() {
    choose(null);
    requestAnimationFrame(() => exploreButton.current?.focus({ preventScroll: true }));
  }

  // ---------------------------------------------------------------- the flight into the planner
  function takeOff(event: MouseEvent<HTMLAnchorElement>) {
    if (flight.current) { event.preventDefault(); return; }
    const scene = globe.current;
    // New tabs, reduced motion and a missing scene all get the plain link.
    if (!selected || !scene || calm || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    const href = planHref(selected), at = { plane: 0, camera: 0 };
    const timeline = gsap.timeline({ onUpdate: () => scene.setFlight(at.plane, at.camera) });
    flight.current = { timeline, href, landed: false };
    setFlying(selected);
    scene.setInteractionEnabled(false);
    scene.pauseIdleMotion();
    scene.startFlightTransition(selected.slug);
    router.prefetch(href);
    const curtain = raiseCurtain(selected.name, photoOf(selected));
    flight.current.curtain = curtain;
    timeline
      .to(at, { plane: 1, duration: 2.9, ease: "power1.inOut" }, 0)
      .to(at, { camera: 1, duration: 2.75, ease: "power2.inOut" }, .05)
      .fromTo(curtain.element, { opacity: 0 }, { opacity: 1, duration: .6, ease: "power2.inOut" }, 2.3)
      .fromTo(curtain.picture, { scale: 1.22 }, { scale: 1.06, duration: 1.2, ease: "power2.out" }, 2.3)
      .fromTo(curtain.title, { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: .5, ease: "power3.out" }, 2.5)
      .call(land, undefined, 3);
  }
  function land() {
    const current = flight.current;
    if (!current || current.landed) return;
    current.landed = true;
    current.timeline.kill();
    const { pathname } = new URL(current.href, window.location.href);
    router.push(current.href);
    current.curtain?.leave(pathname);
    // The router should be there at once. If this page is still up in four seconds, a plain page load is better than
    // waiting on a picture. Once it has unmounted the flight is over, so going Back quickly is left alone.
    window.setTimeout(() => { if (flight.current === current) window.location.assign(current.href); }, 4000);
  }

  useEffect(() => {
    if (!flying) return;
    globe.current?.resize();
    skipButton.current?.focus({ preventScroll: true });
    const skip = (event: KeyboardEvent) => { if (event.key === "Escape") land(); };
    window.addEventListener("keydown", skip);
    return () => window.removeEventListener("keydown", skip);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `land` only reads refs
  }, [flying]);

  const photo = selected && photoOf(selected);
  // The Explore guide for this city, when there is one, so the card says what a short trip there looks like.
  const selectedGuide = selected ? journeyGuides.find(guide => guide.slug === selected.slug) : undefined;
  const shownHover = hovered && hovered.slug !== selected?.slug ? hovered : null;
  return <section ref={root} className="landing-hero" aria-labelledby="journey-title" data-globe={status} data-flying={flying ? "" : undefined}>
    <div ref={frame} className="globe-frame" aria-hidden="true">
      <img className="globe-poster" src="/globe/poster.webp" srcSet="/globe/poster-small.webp 720w, /globe/poster.webp 1200w" sizes="(max-width: 900px) 60vw, 80vw" alt="" width={1200} height={1200} fetchPriority="high" />
    </div>
    <div ref={stage} className="globe-stage">
      <span ref={placeLabel} className="globe-label" data-city={selected?.slug} hidden={!selected || status !== "ready"} aria-hidden="true"><b>{selected?.landmark}</b></span>
      <div ref={nearLabels} hidden={status !== "ready" || Boolean(selected)}>
        {[0, 1, 2, 3, 4].map(index => <span key={index} className="globe-label near" aria-hidden="true"><b /></span>)}
      </div>
      <span ref={hoverLabel} className="globe-label" data-city={shownHover?.slug} hidden={!shownHover} aria-hidden="true"><b>{shownHover?.name}</b></span>
    </div>

    <div className="landing-hero-inner shell" inert={Boolean(flying)}>
      <div className="landing-copy">
        <h1 id="journey-title"><span className="hero-line">The world</span> <span className="hero-line">is yours</span> <span className="hero-line landing-accent-line">to explore.</span></h1>
        <div className="hero-choice">
          <div className="landing-foot" data-away={selected ? "" : undefined} inert={Boolean(selected)}>
            <p className="hero-sub">Dream it. Plan it. Experience it.</p>
            <p className="hero-lede">Describe a trip. Get a day-by-day plan on a map that you can change, with an assistant that checks the details.</p>
            <div className="landing-actions hero-actions">
              <Link className="button primary" href="/plan">Start planning <ArrowUpRight size={18} aria-hidden="true" /></Link>
              <button ref={exploreButton} type="button" className="landing-demo-link" onClick={explore}>Explore the world <Globe2 size={16} aria-hidden="true" /></button>
            </div>
          </div>
          <div className="place-card" role="region" aria-label="Chosen destination" aria-live="polite" data-open={selected ? "" : undefined} inert={!selected}>
            {selected && <>
              <figure key={selected.slug}>
                <img src={photo?.src} alt={`${selected.name}, ${selected.country}`} width={850} height={500} />
                <DestinationPhotoCredit photo={photo ?? undefined} />
              </figure>
              <div className="place-text">
                <strong>{selected.name}</strong><span>{selected.country}</span>
                {selectedGuide && <p className="place-guide"><b>{selectedGuide.days.length} days in {selected.name}</b>
                  {selectedGuide.days.map(day => day.visits[0]).join(" · ")}</p>}
                <Link ref={planLink} className="button primary" href={planHref(selected)} onClick={takeOff}>Plan this trip <ArrowUpRight size={18} aria-hidden="true" /></Link>
              </div>
              <button type="button" className="place-close" aria-label={`Close ${selected.name}`} onClick={close}><X size={18} aria-hidden="true" /></button>
            </>}
          </div>
        </div>
      </div>
    </div>

    <div className="globe-cities shell" role="group" aria-label="Choose a destination" inert={Boolean(flying)}>
      {cities.map(city => <button key={city.slug} type="button" aria-pressed={city.slug === selected?.slug}
        onClick={() => choose(city.slug === selected?.slug ? null : city)}
        onPointerEnter={() => point(city)} onPointerLeave={() => point(null)}>{city.name}</button>)}
    </div>
    <p className="globe-credit">Earth imagery: <a href="https://svs.gsfc.nasa.gov/2915" target="_blank" rel="noreferrer">NASA</a></p>

    {flying && <div className="flight-bar">
      <p role="status">Opening your trip to {flying.name}</p>
      <button ref={skipButton} type="button" onClick={land}>Skip <SkipForward size={16} aria-hidden="true" /></button>
    </div>}
  </section>;
}
