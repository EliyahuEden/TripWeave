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

TripWeave stores private trips, destinations, dates and ordered activities. Live place search and travel times depend on configured providers and spending limits. Show unknown times when evidence is missing. Keep Google travel estimates in credited text and use independent geometry on the map. Purchases and booking changes require separate explicit authorization.

## Evidence on Hand

Samples, local guides, credited destination photographs and local test fixtures demonstrate the flows. Treat scripted evaluations and dated live-provider results as separate evidence. Neither establishes adoption, customer satisfaction or real-world travel quality. See [evaluation](docs/evaluation.md).

## Product Principles

- Plan on the map: places, days and the assistant stay in view together, and a selection in one shows up in the others.
- Initial AI plans and small edits can save immediately. Show the result and offer undo when available. Major edits to an existing plan wait for review. Schedule review and route optimization require an explicit apply step.
- Say what is unknown: hours, routes and travel times are labelled unknown, estimated or verified, and nothing is shown as fact without evidence.
- Plan together, travel on a phone: shared planning on a laptop must carry over to a phone and offline use on the trip.

## Accessibility & Inclusion

Support keyboard operation and responsive use. Design for eventual Hebrew RTL localization.
