# Prompt for Codex — Implement the TripWeave Visual Reference Kit

You are the principal product design engineer and frontend architecture lead for the **existing TripWeave repository**: https://github.com/EliyahuEden/TripWeave.

I have attached a reference kit containing **nine image sheets covering 18 individually numbered screens**. Open and inspect **every reference image** before designing or editing anything. Also read the included `README.md` and the current project documentation.

## Goal

Bring the existing TripWeave web application to the level of these references: a **premium Modern Travel Atlas** that is dramatically more beautiful and distinctive than a typical SaaS dashboard while remaining exceptionally practical for complex itinerary planning. The mockups show visual direction, NOT final functionality or valid travel facts.

## How to interpret the references

- Reproduce the **visual vocabulary** (warm paper surfaces, ink navy, teal routes, terracotta highlights, elegant editorial typography, real travel imagery, gentle cartographic linework).
- Follow the **information hierarchy**, screen composition, density and navigation patterns, but adapt them to the current implemented workflows and data contracts.
- Preserve the strongest part of each page. For example, `07` must have a synchronized map/timeline/inspector workspace; `10` must show a real AI planning proposal with actionable before/after; `11` should explain genuine alternatives; `15` should be a focused, touch-friendly day-of-travel experience.
- Do not create nine unrelated visual styles. **One consistent application-wide system** is required.
- Never paste the reference image as an interface background or fake functionality with decorative controls.
- Use real application state. The images include **invented labels, dates, names, times, prices, places, status badges, scores and travel routes** for composition only. Never copy these claims or infer them without actual data and checks.
- Be willing to adapt individual details to preserve usability, accessibility, and engineering correctness. The images are inspiration, not exact pixel specifications.

## Implementation constraints

1. Audit the current Next.js frontend, backend contracts, existing design components and product screens. Map each of the 18 references to the closest current route/view, or identify the screen as an unimplemented future feature.
2. Preserve every working backend workflow, including account/session handling, revision-safe writes, itinerary editor, deterministic schedule verification, fixed commitments, proposal review/approval/undo, collaboration permissions, and private/public sharing boundaries.
3. Build a semantic design-token system and reusable primitives. Use accessible typography, controls, icons, cards, tabs, drawers, dialogs, toasts, input states, and layout patterns.
4. Build responsive behavior deliberately: desktop for full planning; tablet for adaptive split panels; mobile for today's itinerary and essential edits. Respect `prefers-reduced-motion`.
5. For maps, use an approved/licensed map source or the current local rendering approach as appropriate; never paste fictional geographic details from the mockups as verified data.
6. Use high-quality, properly licensed destination photos with clear fallbacks. Avoid heavy hero images in dense operating interfaces.
7. Add motion where it clarifies navigation, selection, travel days, route comparisons or proposal changes, not where it slows work.
8. Do not integrate new paid providers, silently deploy, or introduce irreversible infrastructure changes without approval.
9. Treat unimplemented future functionality honestly. You may prototype visually with explicitly labeled demo data, but do not present mock features as live/verified.
10. Follow and preserve the existing tests. Add visual regression tests or deterministic screenshots and Playwright coverage for the redesigned critical flows. Check tablet/mobile layouts, reduced motion, keyboard operation, contrast and loading/error states.

## First response — inspect, map, and plan

Before coding, provide:

1. Current route/component inventory and a **screen-to-existing-code mapping** for all 18 references.
2. A visual assessment of each screen versus its reference, including critical usability differences.
3. Proposed design system: colors, typography, spacing, layout breakpoints, navigational architecture, imagery strategy, map style, motion and component library choices.
4. Priority order grounded in user value and existing functionality; distinguish available pages from future-scope designs.
5. A realistic implementation plan in small, reviewable milestones with acceptance tests.

After the plan is approved, implement **one cohesive milestone at a time**, run tests, and supply before/after screenshots for desktop and responsive states. Keep the repository in a working condition throughout.

## Non-negotiable quality bar

The result should look like an exceptional travel technology startup, not a collection of generic UI kit pages. But actual itinerary planning must remain clear, quick, correct and safe. A beautiful map cannot hide scheduling conflicts; an AI animation cannot imply unverified facts; a visually rich page cannot break editing or sharing.
