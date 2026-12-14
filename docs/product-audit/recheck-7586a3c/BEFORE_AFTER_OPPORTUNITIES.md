# Visual comparisons at 390 × 844

Each pair uses the same screen size. All images show running builds. The proposed next changes are text recommendations. Pixel positions are approximate readings from the screenshots.

| Surface | 7883412 | 7586a3c |
|---|---|---|
| My trips | ![Old library](../screens/library-390.jpg) | ![New library](screens/library-390.jpg) |
| Budget | ![Old budget](../screens/budget-390.jpg) | ![New budget](screens/budget-390.jpg) |
| Trip Mode | ![Old day](../screens/today-390.jpg) | ![New day](screens/today-390.jpg) |
| Proposed route | ![Old proposal](../screens/settled-390.jpg) | ![New proposal](screens/settled-390.jpg) |

1. **My trips** moved the first card from about y675 to y341. Its overview link fits on screen. The [expanded map](screens/expanded-map-390.jpg) is a deliberate choice. Keep the card reachable when filters change.
2. **Budget** moved the summary from y473 to y288. Spending categories appear in the initial view. Preserve the compact header and retain Trip tools when refining navigation.
3. **Trip Mode** replaces an empty-sounding message with two flexible visits and Belém Tower. Show actual download readiness in the same area. A fresh-install traveller should never have to infer that an online reload is required.
4. **Proposal** now has numbered markers and a visible switch. Compare [the decision](screens/review-390.jpg), [after choosing a stop](screens/from-review-390.jpg) and [Current](screens/from-review-current-390.jpg). Make the selected number persistent and announce its name and time. The proposed stop card belongs only on Proposed.

## Other high-value transitions

- [Rome dates](screens/dates-390.jpg) → [sign-in required](screens/sign-required-390.jpg). Keep a short locked summary of the entered dates and party while the person signs in. Restore for confirmation.
- [Chat](screens/AI-390.jpg) → [schedule review](screens/planning-390.jpg). Use the same schedule-review title inside the tool, then show the target date and pending or applied state. Remove the competing generic assistant label.
- [Current without coordinates](screens/current-390.jpg). Replace the select-a-pin instruction with “2 visits need locations” and a list jump. The screen-reader count already distinguishes mapped from unmapped stops.
