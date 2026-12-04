# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js, React, TypeScript, FastAPI and a PostgreSQL deployment path.

## Users

Independent travelers, with couples and small groups coordinating multi-day plans as the initial audience.

## Product Purpose

Plan trips around the time, evidence and commitments that can constrain a real day.

## Positioning

Map-led AI co-planning: the AI assistant, the day-by-day itinerary editor and the map work side by side on one screen, so travelers plan visually with the assistant's help instead of switching between a chat, a list and a separate map.

## Operating Context

Travelers plan at home on a laptop, often weeks ahead and together with travel companions (shared trips, invitations, read-only links). During the trip they switch to a phone: Trip mode shows the day in the destination's time zone, the next stop and fixed commitments, and the itinerary can be downloaded for offline use.

## Capabilities and Constraints

The first studio stores private trips, destinations, dates and ordered activities. It displays fixture or manually entered coordinates. Live hours and routing remain unknown until a provider is approved. Future AI changes require deterministic validation and human approval. Purchases and booking changes require separate explicit authorization.

## Evidence on Hand

Only sample content exists today: the Lisbon and Chengdu sample trips, the local sample place catalog, and destination photos with recorded credits (`apps/web/app/place-photography.ts`). Hours, routes and timings in the samples are illustrative. There are no real users, testimonials, usage figures or pilot results to cite; do not invent them.

## Product Principles

- Plan on the map: places, days and the assistant stay in view together, and a selection in one shows up in the others.
- The assistant proposes, the traveler decides: AI changes are previewed against the saved plan and saved only after approval.
- Say what is unknown: hours, routes and travel times are labelled unknown, estimated or verified, and nothing is shown as fact without evidence.
- Plan together, travel on a phone: shared planning on a laptop must carry over to a phone and offline use on the trip.

## Accessibility & Inclusion

Support keyboard operation and responsive use. Design for eventual Hebrew RTL localization.
