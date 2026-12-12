---
name: TripWeave
description: Map-led trip planning with an AI assistant, a day-by-day editor and evidence-labelled facts.
colors:
  planner-ink: "#101a2c"
  planner-ink-2: "#2a3850"
  planner-muted: "#5a687d"
  planner-faint: "#5e6b80"
  planner-line: "#e3e8f0"
  planner-line-strong: "#d0d8e4"
  planner-cloud: "#f3f5f9"
  planner-white: "#ffffff"
  action-blue: "#245fd8"
  action-blue-ink: "#1a4cb6"
  action-blue-soft: "#ebf1fd"
  planner-aqua: "#2fbdb8"
  planner-night: "#13213a"
  saved-green: "#2aa36b"
  draft-amber: "#e7841b"
typography:
  page-title:
    fontFamily: "DM Sans Variable, system-ui, sans-serif"
    fontSize: "1.32rem"
    fontWeight: 740
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  trip-title:
    fontFamily: "DM Sans Variable, system-ui, sans-serif"
    fontSize: "1.18rem"
    fontWeight: 720
    lineHeight: 1.25
    letterSpacing: "-0.012em"
  panel-title:
    fontFamily: "DM Sans Variable, system-ui, sans-serif"
    fontSize: "1.1rem"
    fontWeight: 720
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  field-label:
    fontFamily: "DM Sans Variable, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1.2
  control:
    fontFamily: "DM Sans Variable, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 560
    lineHeight: 1.2
  meta:
    fontFamily: "DM Sans Variable, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.2
rounded:
  control: "8px"
  panel: "12px"
  popover: "14px"
  card: "16px"
  pill: "999px"
components:
  button-primary:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.planner-white}"
    rounded: "{rounded.control}"
    height: "36px"
    padding: "0 14px"
  button-primary-hover:
    backgroundColor: "{colors.action-blue-ink}"
  button-secondary:
    backgroundColor: "{colors.planner-white}"
    textColor: "{colors.planner-ink}"
    rounded: "{rounded.control}"
  icon-button:
    textColor: "{colors.planner-ink-2}"
    rounded: "{rounded.control}"
    size: "36px"
  icon-button-pressed:
    backgroundColor: "{colors.action-blue-soft}"
    textColor: "{colors.action-blue}"
  day-pill:
    backgroundColor: "{colors.planner-white}"
    textColor: "{colors.planner-ink}"
    rounded: "{rounded.pill}"
    height: "32px"
    padding: "0 14px"
  day-pill-selected:
    backgroundColor: "{colors.planner-night}"
    textColor: "{colors.planner-white}"
  chip:
    backgroundColor: "{colors.planner-white}"
    textColor: "{colors.planner-ink}"
    typography: "{typography.control}"
    rounded: "{rounded.control}"
    height: "40px"
    padding: "0 14px"
  field:
    backgroundColor: "{colors.planner-white}"
    rounded: "{rounded.panel}"
    padding: "12px 14px"
  plan-card:
    backgroundColor: "{colors.planner-white}"
    rounded: "{rounded.card}"
    padding: "18px"
---

# TripWeave design

## Overview

TripWeave combines a midnight-blue public entrance with a bright planning workspace. The planning palette uses cloud #F4F7FC, white, navy #182B48, and action blue #225AC9. Aqua #49D5D0 complements the public globe. DM Sans serves headings, dates, controls and planning evidence. Destination photographs retain source credits in the trip library, trip headers, and previews.

Plan a trip and My trips share a map-led frame: a working panel on the left with My trips, Plan a trip and Explore in its header, and a full-height destination map on the right. The itinerary studio fills the screen. A thin title bar carries the menu, trip name, dates, destinations, save status and icon actions; the menu holds workspace links, trip tools, other trips and account links. The studio groups the assistant, day-by-day editor and map. Activity details and route comparison open within the editor. Trip Mode has its own day, next activity, and offline itinerary layout.

Show unknown, stale, estimated and verified facts in text alongside the relevant place or route. The local Belém map supplies geographic context. Coordinate-only maps identify their coverage. The app shows no route line or travel duration without route evidence. Planning proposals show the saved and suggested schedule side by side before approval.

## Colors

The tokens above are the planner palette, defined once in `apps/web/app/planner.css` and used by the studio, draft planner, Plan a trip and My trips. The public entrance and older atlas screens keep their own navy and blue from the atlas stylesheets.

- **Action blue** (#245FD8) marks primary buttons, links, focus rings, the open field and the selected stop. Its deeper ink (#1A4CB6) is the hover state; the soft tint (#EBF1FD) backs pressed icon buttons and drop targets.
- **Night** (#13213A) fills the selected day pill and selected map chip, so the current day reads as a solid shape against white.
- **Ink, muted and faint** carry text at three levels. Faint (#5E6B80) is the lightest text allowed and still reaches 4.5:1 on every panel background.
- **Cloud** (#F3F5F9) is the page behind white panels; lines (#E3E8F0, #D0D8E4) separate panels and outline controls instead of shadows.
- **Aqua** (#2FBDB8) is a secondary accent only; it never carries an action.
- **Day colors** come from `planner-theme.ts` and tie each day's pill, overview row and map pins together. They identify days and never signal status.
- **Status dots**: green (#2AA36B) for saved, amber (#E7841B) for an undated draft, always next to words that say the same.

## Typography

DM Sans (served locally as DM Sans Variable) sets everything in the planner: titles, controls, dates and evidence. Hierarchy comes from weight and size inside a narrow range, not from a second family. Titles sit at 700–740 weight with slight negative tracking; controls at 560–650; meta text at 500. Text never drops below 12px, and long place names wrap or truncate with an ellipsis rather than shrinking.

## Screen guide

The 18 reference screens map to the existing workflows below. The [browser gallery](docs/design-review/README.md) uses private test trips and the local sample catalog.

| Screen | Entry | Interaction |
| --- | --- | --- |
| 01 Landing | `/` | Choose a city on the globe or from the row of names, fly into a prefilled trip, or start an empty one. |
| 02 Authentication | `/sign-in` | Sign in, reveal the password or enter account recovery. |
| 03 My Trips | `/trips` | Filter, sort and switch between grid and list beside a map of saved destinations. |
| 04 Create | `/plan` | Add destinations under Heading to, set exact or flexible dates in Date/Duration, and choose companions, style, pace, stay and rhythm in Preferences. Recent trips sit below the form. The form also links to prompt entry, import and samples. |
| 05 Onboarding | Plan from a prompt | Review extracted dates, pace, interests, arrival protection and must-visit places for Lisbon or Chengdu. |
| 06 Overview | Trip overview | See saved totals and jump directly to a day. |
| 07 Studio | Itinerary studio | Resize the assistant, editor and map, focus a panel, switch Itinerary, Ideas and Bookings, change days with the day pills, filter map categories, and inspect or edit a stop. Undated drafts use the same studio. |
| 08 Discovery | `/explore` | Filter places, save one or add it to a trip. |
| 09 Place detail | Open Place details | Inspect coordinates, source coverage and other catalog places. |
| 10 AI workspace | AI planning | Submit a request, review its recorded tool steps, preview, approve or undo. |
| 11 Alternatives | Trip alternatives | Compare day drafts and map pins for Lisbon or Chengdu, saved-visit timings for any city, or city orders supported by saved intercity evidence. |
| 12 Conflict inspector | Schedule check | Check the full itinerary and inspect the selected day's activities, map and proposed fixes. |
| 13 Reservations | Commitments | Filter and record fixed transfers or reservations. |
| 14 Sharing | People & sharing | Suggest places, vote and review trip decisions. Owners manage access, invitations and read-only links. |
| 15 Trip Mode | Trip mode | View the selected day's local time, next stop, commitments and offline download. |
| 16 History | Journey history | Inspect saved revisions, preview their changes and confirm a permitted restore. |
| 17 Budget | Budget | Set a target, record expenses and inspect spending within one currency. |
| 18 Settings | `/settings` | Save a profile, control whether new planning briefs reuse your pace and download a private trip archive. |

From 1180 CSS pixels, the assistant, editor and map start at approximately 26%, 27% and 47% of the workspace. Keyboard and pointer controls resize the splitters. Tablet layouts keep the day editor and map together where space permits, and phones switch between List (the day editor with the assistant below it), AI and Map. On narrow screens the destinations and save status sit on a second line under the trip name, and status notices stay visible at every width. Map fits leave room for the chip rows, caption and attribution as they measure at that size, and only the chips themselves catch taps. Trip Mode has touch navigation to the day, commitments and offline download. Marker numbers are part of their accessible names. A newly selected offscreen stop returns into view.

Shared semantic colors, compact spacing, panel radii, shadows, and short transitions live in the atlas and travel experience stylesheets; the studio and start pages take their tokens from the planner stylesheet, loaded last. Day colors mark day pills, overview rows and map pins. Small grey text keeps at least 4.5:1 contrast on every panel background. DM Sans is served locally. The [photograph registry](apps/web/app/place-photography.ts) records authors, source pages, and licenses for sample images. Activity categories provide a fallback for places with no attributed photograph. Transitions communicate selection and respect reduced motion.

The public globe uses a locally optimized [NASA Blue Marble mosaic](https://svs.gsfc.nasa.gov/2915), 19 original landmarks drawn in code and standing at their geographic coordinates, and small airliners on great-circle paths. The still poster is rendered from the same scene and stays when WebGL is missing. The globe loads only on the landing page, after it has painted. Explore and planning use the separate interactive street map and existing coordinate fallback. See [the landing page record](docs/CINEMATIC_LANDING_V2.md).

## Components

- **Title bar**: 56px white bar with a bottom line. Brand mark and menu on the left, then the trip name, dates, destinations and save status; icon buttons and one primary action on the right. On narrow screens the actions become icon-only and the meta wraps under the name.
- **Buttons**: one primary (action blue, 8px radius, 36px tall) per area. Secondary buttons are white with a strong line. Icon buttons are 36px, transparent until hover, and always carry an accessible name and tooltip.
- **Day pills**: 32px rounded pills in a horizontal scroller; the selected day is solid night with white text.
- **Panels**: white, no radius on desktop where they meet edge to edge; 12px radius with a line when they stack on tablets and phones. Each panel has a head with a 1.1rem title and its tools.
- **Plan card and fields**: the start form is a 16px-radius white card. Fields are 12px-radius boxes with a label and an icon; focus or an open popover turns the border action blue with a soft ring.
- **Popovers**: 14px radius, lifted shadow, capped at 56% of the viewport height with a sticky footer for Confirm and Clear. On phones they open in the page flow and close on a click outside, not on press.
- **Chips**: 40px option chips in an auto-fill grid for preferences; map category chips are compact white pills floating over the map, where only the chips themselves catch taps.
- **Map pins**: numbered circles in the day color; the number is part of the accessible name.
