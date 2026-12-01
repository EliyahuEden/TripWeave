# TripWeave — Visual Design Reference Kit

This reference kit provides **18 distinct UI screen concepts in 9 image sheets**, each showing two numbered screens. The designs are intended as visual direction for evolving the existing TripWeave product, not as static images to place inside the application.

## Visual concept

**Modern Travel Atlas:** an editorial travel magazine meets a reliable travel planning studio. Beautiful, warm and adventurous in discovery, yet precise, legible, and calm during itinerary editing.

### Visual tokens (starting suggestions)

| Token | Value | Use |
| --- | --- | --- |
| Atlas Ivory | `#F7F4ED` | Main light background |
| Ink Navy | `#182B35` | Text, navigation, strong actions |
| Ocean Teal | `#2D7A7B` | Active routes, selections, primary accents |
| Terracotta | `#C9785A` | Warm brand accents and selected secondary actions |
| Soft Sand | `#E6DCCB` | Quiet backgrounds and dividers |

Use a restrained expressive editorial serif for major marketing and page headings, and a readable modern sans-serif for operational UI. Use generous whitespace, precise grids, gentle shadows, contour-map linework, route graphics, and carefully licensed destination photography.

### Screen map

| Image file | Top screen | Bottom screen |
| --- | --- | --- |
| `01-02-landing-and-sign-in.png` | 01 — Landing Page | 02 — Sign In |
| `03-04-my-trips-and-create-trip.png` | 03 — My Trips | 04 — New Trip Creation |
| `05-06-ai-onboarding-and-trip-overview.png` | 05 — AI Trip Onboarding | 06 — Trip Overview |
| `07-08-itinerary-studio-and-discovery.png` | 07 — Itinerary Studio | 08 — Destination Discovery |
| `09-10-place-detail-and-ai-workspace.png` | 09 — Place Detail | 10 — AI Planning Workspace |
| `11-12-plan-alternatives-and-schedule-inspector.png` | 11 — Plan Alternatives | 12 — Schedule Conflict Inspector |
| `13-14-reservations-and-sharing.png` | 13 — Reservations & Commitments | 14 — People & Sharing |
| `15-16-mobile-trip-mode-and-history.png` | 15 — Mobile Trip Mode | 16 — Trip History & Versions |
| `17-18-budget-and-settings.png` | 17 — Trip Budget & Insights | 18 — Settings & Account |

## Fidelity guidance

1. Treat each image as a **layout, visual hierarchy, spacing, component and mood reference**, not a screenshot of implemented functionality.
2. **Do not copy demo data as factual truth:** AI-generated mockups include illustrative dates, prices, travel times, attraction details, availability, verification badges, bookings, user names, percentages, and maps. Use only actual persisted data or clearly labeled demonstration fixtures.
3. **Do not turn a mockup into a feature claim.** If a design references a feature not yet implemented, keep it disabled or visibly forthcoming until production functionality and tests exist.
4. **Preserve TripWeave's existing data boundaries, authorization rules, revision checking, locked commitments, deterministic validation and AI proposal/approval path.** The UI must use the actual application services.
5. Build components and design tokens, not a giant static page. Ensure keyboard/touch accessibility, responsive layouts, loading and error states, and reduced-motion support.
6. Use a shared design system on all screens, but let the **landing page inspire** and the **planning studio prioritize function**.
7. Test with both sample trips and real complex, multi-city datasets. New maps and external data must respect licensing and provider limits.

## Suggested implementation order

1. Design tokens, typography, navigation, buttons, cards, panels, responsive primitives.
2. Core itinerary studio (07), AI workspace (10), schedule inspector (12), trip overview (06).
3. My Trips (03), new trip (04), onboarding (05), discovery (08), place details (09).
4. Alternatives (11), reservations (13), collaboration (14), mobile trip mode (15).
5. Landing page (01), sign-in (02), history (16), budget (17), settings (18), with scope adjusted to actual existing features.

See `CODEX_DESIGN_IMPLEMENTATION_PROMPT.md` for a ready-to-paste instruction to the coding agent.
