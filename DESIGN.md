# TripWeave design

TripWeave combines a midnight-blue public entrance with a bright planning workspace. The planning palette uses cloud #F4F7FC, white, navy #182B48, and action blue #225AC9. Aqua #49D5D0 complements the public globe. DM Sans serves headings, dates, controls and planning evidence. Destination photographs retain source credits in the trip library, trip headers, and previews.

Plan a trip and My trips share a map-led frame: a working panel on the left with My trips, Plan a trip and Explore in its header, and a full-height destination map on the right. The itinerary studio fills the screen. A thin title bar carries the menu, trip name, dates, destinations, save status and icon actions; the menu holds workspace links, trip tools, other trips and account links. The studio groups the assistant, day-by-day editor and map. Activity details and route comparison open within the editor. Trip Mode has its own day, next activity, and offline itinerary layout.

Show unknown, stale, estimated and verified facts in text alongside the relevant place or route. The local Belém map supplies geographic context. Coordinate-only maps identify their coverage. The app shows no route line or travel duration without route evidence. Planning proposals show the saved and suggested schedule side by side before approval.

## Screen guide

The 18 reference screens map to the existing workflows below. The [browser gallery](docs/design-review/README.md) uses private test trips and the local sample catalog.

| Screen | Entry | Interaction |
| --- | --- | --- |
| 01 Landing | `/` | Explore the globe or city selector, start a prefilled trip, or open the Lisbon sample. |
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

The public globe uses a locally optimized [NASA Blue Marble mosaic](https://svs.gsfc.nasa.gov/2915), 3D landmarks mounted at their geographic coordinates, and three 3D passenger jets that bank around the Earth with glowing trails. The landmarks rotate with the Earth and cast shadows on its surface. The loading poster shows the same scene. The globe loads only on the landing page. Explore and planning use the separate interactive street map and existing coordinate fallback.
