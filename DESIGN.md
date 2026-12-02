# TripWeave design

TripWeave pairs a warm ivory canvas with a deep teal workspace rail and selective terracotta actions. Newsreader gives trip and day titles a travel-editorial character. DM Sans keeps dates, controls and planning evidence readable. Destination photography belongs in the landing hero, trip library, trip headers and sign-in. Photo credits travel with the imagery.

The workspace rail takes travelers to the trip overview, route and stages, studio, planning tools, commitments, sharing, history and budget. The studio brings the assistant, day-by-day editor and map together. Activity details open within the editor. The assistant shows planning runs, proposal review and sample discovery. Trip mode has its own day, next activity and offline itinerary layout.

Show unknown, stale, estimated and verified facts in text alongside the relevant place or route. The local Belém map supplies geographic context. Coordinate-only maps identify their coverage. The app shows no route line or travel duration without route evidence. Planning proposals show the saved and suggested schedule side by side before approval.

## Screen guide

The 18 reference screens map to the existing workflows below. The [browser gallery](docs/design-review/README.md) uses private test trips and the local sample catalog.

| Screen | Entry | Interaction |
| --- | --- | --- |
| 01 Landing | `/` | Open a sample itinerary and select a day or place. |
| 02 Authentication | `/sign-in` | Sign in, reveal the password or enter account recovery. |
| 03 My Trips | `/trips` | Filter, sort and switch between grid and list. |
| 04 Create | `/plan` | Choose a brief, destinations, file import or sample. |
| 05 Onboarding | Plan from a prompt | Review extracted dates, pace, interests, arrival protection and must-visit places for Lisbon or Chengdu. |
| 06 Overview | Trip overview | See saved totals and jump directly to a day. |
| 07 Studio | Itinerary studio | Resize the assistant, editor and map, focus a panel, change days, and inspect or edit a stop. |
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

The rail uses light paper for the trip library and account and dark teal inside a journey. From 1180 CSS pixels, the assistant, editor and map start at approximately 26%, 27% and 47% of the workspace. Keyboard and pointer controls resize the splitters. Tablet layouts keep the day editor and map together where space permits, and phones switch between List, AI and Map. Trip Mode has touch navigation to the day, commitments and offline download. Marker numbers are part of their accessible names. A newly selected offscreen stop returns into view.

Shared semantic colors live in the atlas stylesheets. Newsreader and DM Sans are served locally. The [photograph registry](apps/web/app/place-photography.ts) records authors, source pages and licenses for locally optimized place images. Only known sample places use those images. User-entered places use category icons. Short CSS transitions communicate selection and proposal changes and respect reduced motion.
