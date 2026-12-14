# Before and after opportunities

All images are current local Chrome captures. The proposed changes are **written design concepts only**. Each concept retains DM Sans, existing --tp-* colors, visible source credits and keyboard operation. IDs link the decisions to [implementation and tests](IMPROVEMENT_BACKLOG.md).

## 1 · Make the map part of the approval decision · TW07 and TW21

Current [desktop workspace](screens/review-1440.jpg). The early [map frame](screens/proposed-390.jpg) precedes the connector. Compare the two settled phone views.

Current review | Current map after loading
---|---
![Proposal text and decision](screens/review-390.jpg) | ![Two hollow pins, dashed line and current estimates tray](screens/settled-390.jpg)

**Concept · medium.** Keep the tab switch and selected day. Directly below it place Current and Proposed with a two-stop change count. Proposed uses numbered outlined markers and a bottom sheet with the same numbered names, additions, removals and fixed visits. One line explains the dash as visit order. Omit saved-leg estimates while comparing. The sheet returns to the exact review with focus on its heading. On desktop use the same comparison selection in the existing three columns. Require the same explicit Apply on either device.

**Success check** A traveller can identify the first new stop, see what disappears, return and decline without changing the itinerary. Test same-name stops and a day without coordinates.

## 2 · Put the next decision first in Trip Mode · TW08

Current flexible day | Current timed day
---|---
![Untimed Lisbon day](screens/today-390.jpg) | ![Timed first visit](screens/atlas-15-trip-mode-390.jpg)

**Concept · small.** Keep local day, offline status and time zone visible. For an untimed day show “2 flexible visits” followed by the first unfinished name, Open location and See all. Then show the map. Keep the scheduled card and existing delay actions when a time exists. Keep fixed commitments distinct and display unresolved times explicitly. This lets someone start walking without converting a suggestion into a booking.

**Success check** At 320 the first useful action appears before the map. Checking off the last flexible visit shows completion instead of an empty day.

## 3 · Make My trips a fast return path · TW12

Current list | Current failure
---|---
![Map above phone list](screens/listview-390.jpg) | ![Map above failed fetch](screens/atlas-state-error-390.jpg)

**Concept · small.** On phones, put title and Create on one line, then status filters, sort and layout. Place the active trip next. Map becomes a named toggle, omitted without points. A failed collection gets Retry directly after the title. Keep the [desktop split](screens/library-1440.jpg). A person returning to a plan gets immediate access to it.

**Success check** The first trip or Retry is visible at 390 without scrolling. A list → map → list round trip retains filter and focus.

## 4 · Remove ambiguity from guide creation · TW06 and TW14

Current guide | Current import entry
---|---
![Rome guide](screens/guide-390.jpg) | ![Generic create modal on import](screens/import-390.jpg)

**Concept · medium.** Keep Rome's photograph and three-day outline. Offer Save as draft and an optional Plan with AI when available. The latter opens the existing date and group fields with the guide title and three days preselected. Show what will be saved before generation. For import, put “Create a trip for your visits” over the setup form and “Continue to import” on the action. A traveller can predict which action saves and which starts work.

**Success check** A guest who wants a draft creates exactly one with no invented dates. A dated trip reflects explicitly selected weekdays and party.

## 5 · Move secondary work into reach · TW13, TW15 and TW16

Current schedule check | Current undated editor
---|---
![Repeated navigation](screens/atlas-12-conflicts-390.jpg) | ![Repeated itinerary names](screens/draft-390.jpg)

**Concept · small for typography, medium for navigation.** On phones use one back link naming the trip, a task title and day selector. Show the first collision and Preview fix before supporting explanation. Keep advanced evidence and run trace expandable. In the draft use “Day 1 · Rome” with “4 visits · Dates flexible”. Leave long names on their cards. Keep [desktop evidence and map](screens/atlas-12-conflicts-1440.jpg) side by side.

**Success check** The first collision and first activity remain identifiable at 320 and with larger text. Heading hierarchy and return-to-day behavior survive the change.
