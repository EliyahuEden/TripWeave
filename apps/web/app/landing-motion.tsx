"use client";

import { useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(ScrollTrigger, SplitText, useGSAP);

const SKY = {
  dawn: ["#24477a", "#f0a77b"], noon: ["#1b5fae", "#7fd0f0"], dusk: ["#34285f", "#e8825a"], night: ["#0a1530", "#1d2f63"],
} as const;
const clock = (hours: number) => `${String(Math.floor(hours)).padStart(2, "0")}:${String(Math.floor((hours % 1) * 60)).padStart(2, "0")}`;

/**
 * All the motion of the home page. The markup is server-rendered and complete; this only adds movement, and does nothing
 * for visitors who ask for reduced motion. It fades with opacity, never visibility, so links stay reachable by keyboard before
 * they scroll in. Everything it creates is reverted by useGSAP and gsap.matchMedia on unmount.
 */
export function LandingMotion() {
  const marker = useRef<HTMLSpanElement>(null);

  useGSAP(() => {
    const root = marker.current?.closest<HTMLElement>(".travel-landing");
    if (!root) return;
    const q = gsap.utils.selector(root);
    const mm = gsap.matchMedia();

    // ------------------------------------------------------------------ hero
    mm.add({ motion: "(prefers-reduced-motion: no-preference)", fine: "(hover: hover) and (pointer: fine)" }, context => {
      const { motion, fine } = context.conditions as { motion: boolean; fine: boolean };
      if (!motion) return;
      const offs: Array<() => void> = [];
      const hero = q<HTMLElement>(".landing-hero")[0];
      const headline = q<HTMLElement>(".landing-copy h1")[0];

      // The headline is cut into letters that rise out of their line; then the copy; the photographs settle behind.
      const split = SplitText.create(headline, { type: "words,chars", wordsClass: "hero-word", charsClass: "hero-char" });
      gsap.set(headline, { opacity: 1 });
      const intro = gsap.timeline({ defaults: { ease: "power3.out" } });
      intro
        .fromTo(split.chars, { yPercent: 115, rotate: 8 }, { yPercent: 0, rotate: 0, duration: .9, stagger: .028, ease: "power4.out" })
        .fromTo(q(".hero-sub, .hero-actions"), { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: .7, stagger: .1 }, "-=.5")
        .fromTo(q(".field-card"), { y: 70 }, { y: 0, duration: 1.2, stagger: .12, ease: "power4.out" }, 0.15)
        .fromTo(q(".hero-string"), { opacity: 0 }, { opacity: 1, duration: 1.2 }, 0.6);

      // A thread follows the pointer like a loose string, weaving over the photographs; it wanders on its own when nobody moves.
      const paths = q<SVGPathElement>(".hero-string path");
      const points = Array.from({ length: 30 }, () => ({ x: 0, y: 0 }));
      const target = { x: 0, y: 0 };
      let width = 0, height = 0, lastMove = -1e9;
      const measure = () => { const box = hero.getBoundingClientRect(); width = box.width; height = box.height; };
      measure();
      target.x = width * .7; target.y = height * .5;
      for (const point of points) { point.x = target.x; point.y = target.y; }
      const onMove = (event: PointerEvent) => {
        const box = hero.getBoundingClientRect();
        target.x = event.clientX - box.left; target.y = event.clientY - box.top; lastMove = performance.now();
      };
      const tick = (time: number) => {
        if (performance.now() - lastMove > 1800) { target.x = width * (.58 + .3 * Math.sin(time * .55)); target.y = height * (.5 + .32 * Math.sin(time * .83 + 1)); }
        points[0].x += (target.x - points[0].x) * .16; points[0].y += (target.y - points[0].y) * .16;
        for (let index = 1; index < points.length; index++) {
          points[index].x += (points[index - 1].x - points[index].x) * .4; points[index].y += (points[index - 1].y - points[index].y) * .4;
        }
        let d = `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
        for (let index = 1; index < points.length - 1; index++) {
          const a = points[index], b = points[index + 1];
          d += ` Q${a.x.toFixed(1)} ${a.y.toFixed(1)} ${((a.x + b.x) / 2).toFixed(1)} ${((a.y + b.y) / 2).toFixed(1)}`;
        }
        for (const path of paths) path.setAttribute("d", d);
      };
      hero.addEventListener("pointermove", onMove);
      const run = ScrollTrigger.create({ trigger: hero, start: "top bottom", end: "bottom top",
        onToggle: self => { if (self.isActive) { measure(); gsap.ticker.add(tick); } else gsap.ticker.remove(tick); } });
      offs.push(() => { hero.removeEventListener("pointermove", onMove); gsap.ticker.remove(tick); run.kill(); });

      // The photographs drift slower than the page as the hero scrolls away.
      gsap.to(q(".hero-field"), { y: -60, ease: "none", scrollTrigger: { trigger: hero, start: "top top", end: "bottom top", scrub: .6 } });

      if (fine) {
        // Each photograph leans away from the pointer by its own depth; the main buttons are a little magnetic.
        intro.eventCallback("onComplete", () => {
          const movers = q<HTMLElement>(".field-card").map(card => ({
            depth: Number(card.dataset.depth ?? 20),
            x: gsap.quickTo(card, "x", { duration: .9, ease: "power3" }), y: gsap.quickTo(card, "y", { duration: .9, ease: "power3" }),
          }));
          const lean = (event: PointerEvent) => {
            const box = hero.getBoundingClientRect();
            const dx = (event.clientX - box.left) / box.width - .5, dy = (event.clientY - box.top) / box.height - .5;
            for (const mover of movers) { mover.x(-dx * mover.depth * 2); mover.y(-dy * mover.depth * 2); }
          };
          hero.addEventListener("pointermove", lean);
          offs.push(() => hero.removeEventListener("pointermove", lean));
        });
        for (const button of q<HTMLElement>(".hero-actions .button, .weave-final .button")) {
          const bx = gsap.quickTo(button, "x", { duration: .5, ease: "power3" }), by = gsap.quickTo(button, "y", { duration: .5, ease: "power3" });
          const pull = (event: PointerEvent) => {
            const box = button.getBoundingClientRect();
            bx((event.clientX - (box.left + box.width / 2)) * .22); by((event.clientY - (box.top + box.height / 2)) * .32);
          };
          const drop = () => { bx(0); by(0); };
          button.addEventListener("pointermove", pull); button.addEventListener("pointerleave", drop);
          offs.push(() => { button.removeEventListener("pointermove", pull); button.removeEventListener("pointerleave", drop); });
        }
      }
      return () => { offs.forEach(off => off()); split.revert(); };
    });

    // ------------------------------------------------------------------ one day, pinned: dawn to dusk
    mm.add({ motion: "(prefers-reduced-motion: no-preference)", wide: "(min-width: 901px)" }, context => {
      const { motion, wide } = context.conditions as { motion: boolean; wide: boolean };
      if (!motion || !wide) return;
      const scene = q<HTMLElement>(".day-scene")[0];
      const pin = q<HTMLElement>(".day-pin")[0];
      const sky = q<HTMLElement>(".day-sky")[0];
      const sun = q<HTMLElement>(".day-sun")[0];
      const stars = q<HTMLElement>(".day-stars")[0];
      const readout = q<HTMLElement>(".day-clock")[0];
      const stops = q<HTMLElement>(".day-stop");
      const path = q<SVGPathElement>(".day-route path")[0];
      const svg = q<SVGSVGElement>(".day-route")[0];
      if (!scene || !pin || !sky || !sun || !readout || !path || stops.length !== 3) return;
      scene.classList.add("day-live");

      // The route runs through the three stops where they actually sit, and is revealed as the day goes on.
      const build = () => {
        const w = pin.clientWidth, h = pin.clientHeight;
        const centers = stops.map(stop => [stop.offsetLeft + stop.offsetWidth / 2, stop.offsetTop + stop.offsetHeight / 2]);
        const all = [[-40, centers[0][1] + 80], ...centers, [w + 40, centers[2][1] - 90]];
        let d = `M${all[0][0]} ${all[0][1]}`;
        for (let index = 1; index < all.length; index++) {
          const [x0, y0] = all[index - 1], [x1, y1] = all[index], mid = (x0 + x1) / 2;
          d += ` C ${mid} ${y0}, ${mid} ${y1}, ${x1} ${y1}`;
        }
        svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
        path.setAttribute("d", d);
      };

      // The sky is mixed by hand (dawn, noon, dusk, night) from the scroll progress; custom properties do not tween from nothing.
      const at = [0, .45, .8, 1];
      const tops = [SKY.dawn[0], SKY.noon[0], SKY.dusk[0], SKY.night[0]], bottoms = [SKY.dawn[1], SKY.noon[1], SKY.dusk[1], SKY.night[1]];
      const mix = (list: readonly string[], p: number) => {
        const i = Math.min(at.length - 2, at.findIndex((_, index) => p <= at[index + 1]));
        return gsap.utils.interpolate(list[i], list[i + 1], (p - at[i]) / (at[i + 1] - at[i])) as string;
      };
      const paint = (p: number) => { sky.style.setProperty("--sky-top", mix(tops, p)); sky.style.setProperty("--sky-bottom", mix(bottoms, p)); };
      paint(0);
      gsap.set(stops, { opacity: 0, y: 50, scale: .94 });
      gsap.set(svg, { clipPath: "inset(0 100% 0 0)" });
      const hours = { h: 9 };
      const progress = { p: 0 };
      readout.textContent = clock(9);

      const day = gsap.timeline({ defaults: { ease: "none" }, scrollTrigger: {
        trigger: pin, start: "top top", end: "+=2600", pin: true, scrub: .6, anticipatePin: 1, invalidateOnRefresh: true, onRefresh: build,
      } });
      day
        .to(hours, { h: 18, duration: 1, onUpdate: () => { readout.textContent = clock(hours.h); } }, 0)
        .to(progress, { p: 1, duration: 1, onUpdate: () => paint(progress.p) }, 0)
        .fromTo(sun, { x: "-12vw", y: "70vh" }, { x: "104vw", duration: 1 }, 0)
        .to(sun, { y: "4vh", ease: "sine.out", duration: .5 }, 0)
        .to(sun, { y: "78vh", ease: "sine.in", duration: .5 }, .5)
        .to(stars, { opacity: 1, duration: .16 }, .84)
        .to(svg, { clipPath: "inset(0 0% 0 0)", duration: .86 }, .04);
      [[.02, 0], [.5, 1], [.86, 2]].forEach(([at, index]) =>
        day.to(stops[index], { opacity: 1, y: 0, scale: 1, duration: .07, ease: "back.out(1.6)" }, at));

      requestAnimationFrame(() => ScrollTrigger.refresh());
      return () => scene.classList.remove("day-live");
    });

    // ------------------------------------------------------------------ cities and the closing marquee
    mm.add({ motion: "(prefers-reduced-motion: no-preference)", wide: "(min-width: 901px)" }, context => {
      const { motion, wide } = context.conditions as { motion: boolean; wide: boolean };
      if (!motion) return;
      const offs: Array<() => void> = [];
      const strip = q<HTMLElement>(".city-strip")[0];
      const items = q<HTMLElement>(".city-item");

      gsap.from(items, { y: 60, opacity: 0, duration: .8, stagger: .07, ease: "power3.out", scrollTrigger: { trigger: strip, start: "top 85%", once: true } });
      if (wide && strip) {
        // The strip opens under the pointer or the keyboard focus: one photograph grows, the rest make room.
        const open = (item: HTMLElement) => {
          items.forEach(other => other.classList.toggle("is-open", other === item));
          gsap.to(items, { flexGrow: (_: number, element: HTMLElement) => element === item ? 5 : 1, duration: .7, ease: "power3.out", overwrite: true });
        };
        const close = () => { items.forEach(other => other.classList.remove("is-open")); gsap.to(items, { flexGrow: 1, duration: .7, ease: "power3.out", overwrite: true }); };
        const leave = (event: FocusEvent) => { if (!strip.contains(event.relatedTarget as Node | null)) close(); };
        for (const item of items) {
          const enter = () => open(item);
          item.addEventListener("pointerenter", enter); item.addEventListener("focusin", enter);
          offs.push(() => { item.removeEventListener("pointerenter", enter); item.removeEventListener("focusin", enter); });
        }
        strip.addEventListener("pointerleave", close); strip.addEventListener("focusout", leave);
        offs.push(() => { strip.removeEventListener("pointerleave", close); strip.removeEventListener("focusout", leave); });
      }

      // The marquee of city names runs on its own, and speeds up with the scroll.
      const track = q<HTMLElement>(".marquee-track")[0];
      if (track) {
        const loop = gsap.to(track, { xPercent: -50, repeat: -1, ease: "none", duration: 40 });
        const speed = gsap.quickTo(loop, "timeScale", { duration: .5, ease: "power2" });
        let settle: gsap.core.Tween | undefined;
        ScrollTrigger.create({ trigger: q(".weave-final")[0], start: "top bottom", end: "bottom top", onUpdate: self => {
          speed(1 + Math.min(Math.abs(self.getVelocity()) / 300, 8));
          settle?.kill(); settle = gsap.delayedCall(.2, () => speed(1));
        } });
      }
      gsap.fromTo(q(".weave-final h2, .weave-final .landing-actions"), { y: 40, opacity: 0 },
        { y: 0, opacity: 1, duration: .9, stagger: .12, ease: "power3.out", scrollTrigger: { trigger: q(".weave-final")[0], start: "top 70%", once: true } });
      return () => offs.forEach(off => off());
    });

    return () => mm.revert();
  }, { scope: marker });

  return <span ref={marker} hidden />;
}
