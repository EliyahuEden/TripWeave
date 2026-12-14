# UI and interaction review

The gallery uses Chrome desktop and phone emulation. All 147 captures were reviewed in sheets or individually. Selected screens were also examined at full size. The [screen inventory](SCREEN_INVENTORY.md) gives scores for each route. Scores are reviewer judgements within the tested scope. 1 fails its main purpose, 2 has major obstacles, 3 works with material friction, 4 is effective with limited gaps, 5 is exceptional in the observed scope. A dash means Not Verified. Keep production performance and broader accessibility unscored without representative data.

System | Visual | Usability | Function | AI | Reliability | Accessibility | Performance | Maintainability
---|---|---|---|---|---|---|---|---
Globe and landing |5|4|4|–|4|4|–|4
Discovery and guide |4|4|4|–|3|4|–|3
Intake and preferences |4|4|4|4|4|4|–|3
Library |4|4|4|–|4|4|–|4
Manual studio |4|4|4|–|4|4|–|3
Map and routing |4|3|4|–|3|3|–|3
AI chat and review |4|4|3|3|3|3|–|3
Parallel planning |–|3|2|2|2|–|–|3
Schedule review |3|3|4|–|4|3|–|3
Evaluation |–|–|4|3|4|–|–|3
Account and permissions |3|3|4|–|4|3|–|3
Sharing and collaboration |3|3|4|–|4|3|–|3
Travel and offline |4|4|3|–|2|3|–|3

## What a traveller sees

**Discovery.** The globe, selected-city card and flight retain a coherent visual identity. The closing panel has its own action. Explore's photo-led collection is easier to scan than a long form and the guide now makes copying distinct from planning. The sign-in requirement removes the date form entirely. See R07.

**Planning.** The structured intake exposes its form before a large map on phones. The prose version carries a destination photograph on desktop and puts the brief first on mobile. The sample behind the import dialog now has an explanation. The draft no longer repeats the itinerary in its heading. A short list still works better than a world map for recovering a saved trip. The optional map starts with a Natural Earth fallback while the live map loads.

**Studio.** At 1440 the equal context of conversation, itinerary and map supports manual editing. At 1024 and 768 the split layout preserves the itinerary beside geography. At 390 and 320 one panel must explain what happened in another. Return to review focused pending-review correctly. The actual review-to-marker transition loses identity. Proposed stop order is explained in both map overlay and dock while the selected stop receives no emphasis. Prioritize R05 and R09.

**During travel.** The first unfinished flexible visit is now a real destination with an action. The map and bottom navigation still compete for the lower viewport. The most useful addition is a small, truthful offline status next to the date. The cold-install result makes this functional work. Keep the downloaded itinerary available independently.

**Secondary surfaces.** The short blue tool header reduces vertical repetition across stages, commitments, sharing, budget, history and conflicts. Mobile long names have disclosure. The 120-character desktop stress fixture still fills much of the upper left of overview. In schedule review the internal Planning assistant label weakens the newly explicit route title. Invite, account recovery and read-only snapshots remain visually simpler than discovery, appropriate for their narrower tasks.

## Accessibility

The atlas probes checked overflow, rail fit and tagged axe rules. Additional axe scans on the date form and library returned zero violations on both widths. Keyboard globe and desktop stop navigation, reduced motion, and map labels passed where exercised. These do not establish conformance. The two proposed markers had usable names and false pressed states after the review jump. Test the full path with screen readers, touch zoom, keyboard open and a no-coordinate visit. Mobile keyboard-only coverage and real devices remain gaps.
