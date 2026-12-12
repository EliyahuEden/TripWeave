import gsap from "gsap";
import type { DestinationPhoto } from "./destination-photos";

/**
 * The photograph that covers the cut between the globe and the planner. It lives outside React, because the home page
 * unmounts half way through. It never takes a click or the focus, and it always leaves: when the planner is on screen,
 * or after a few seconds whatever happens.
 */
export function raiseCurtain(name: string, photo: DestinationPhoto | undefined) {
  const element = document.createElement("div");
  element.className = "flight-curtain";
  element.setAttribute("aria-hidden", "true");
  const picture = document.createElement("img");
  picture.alt = "";
  if (photo) picture.src = photo.src;
  const title = document.createElement("strong");
  title.textContent = name;
  const credit = document.createElement("small");
  if (photo) credit.textContent = `Photo: ${photo.artist} · ${photo.license} · cropped`;
  element.append(picture, title, credit);
  document.body.append(element);
  let gone = false;

  function remove() { gone = true; gsap.killTweensOf([element, picture, title]); element.remove(); }
  /** Waits for the page at `path` to be there, then fades. */
  function leave(path: string) {
    const began = performance.now();
    const look = () => {
      if (gone) return;
      const arrived = window.location.pathname === path && document.querySelector("main") && !document.querySelector(".travel-landing");
      if (!arrived && performance.now() - began < 5000) { window.setTimeout(look, 60); return; }
      gsap.to(element, { opacity: 0, duration: .55, ease: "power2.inOut", onComplete: remove });
      // Keep the picture travelling forward while it fades, so the arrival is one movement.
      gsap.to(picture, { scale: 1.12, duration: .6, ease: "power1.in" });
    };
    look();
  }
  return { element, picture, title, remove, leave };
}
