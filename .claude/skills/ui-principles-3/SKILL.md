---
name: ui-principles-3
description: Use when building or reviewing carousels, lists that reorder, loading and waiting states, delete flows, tooltips, onboarding checklists, screen transitions, address and phone forms, bottom sheets, pricing pages, settings or any screen people tap and wait on. Applies 19 UX principles (scroll snap through aesthetic-usability) with concrete sizes, timings and thresholds, and flags where a design breaks them.
---

# UI principles: part 3

Use this whenever you build or review an interface people click, swipe, type into or wait on. Every principle below has a number or a rule you can apply directly. Pick the ones that fit the screen. Most screens need four or five, not all nineteen.

When you build, apply the rules quietly and mention the important choices in one line each. When you review, list each problem with the principle it breaks, where it happens, and the fix.

## 1. Scroll snap

A flicked carousel should always land on a whole card. Put `scroll-snap-type: x mandatory` on the track and `scroll-snap-align: start` (or `center`) on each card. Add `scroll-snap-stop: always` when each card is a step people shouldn't skip, like photos in a post. Move the counter and the page dots by exactly one per card. For vertical content taller than the screen, use `proximity` instead of `mandatory`, or parts of it can become impossible to reach.

## 2. Jakob's law

People spend most of their time in other apps, so they expect yours to work the same way. Put things where everyone else does: logo top-left linking home, search at the top, cart and account top-right, settings in the app's own menu, back at the top-left on iOS. Windows 8 removed the Start button and Windows 8.1 put it back a year later. Only break a convention when the gain is big, and teach the new spot the first time.

## 3. Object constancy

When a list sorts, filters or reorders, slide each item from its old spot to its new one. Never let rows teleport. Use FLIP: measure the old positions, apply the new order, offset each item back with `transform`, then animate the offset to zero over 250 to 400ms with ease-out. Motion's `layout` prop does this for you. Keep item keys stable so the same element moves. Under `prefers-reduced-motion`, crossfade instead.

## 4. Labor illusion

Show the work while people wait and the wait feels worth it. In Buell and Norton's study (Harvard, 2011), people rated a service higher when they could see it working, even when it took longer. Name each real step as it happens ("Checking United", "Checking Air Canada"), about one per second, and fill results in as they arrive. Only show work that is really happening, and never add a delay to something that is already fast.

## 5. Poka-yoke

Make big mistakes hard to make. For anything that can't be undone, like deleting a repo or an account, ask people to type its name and keep the delete button disabled until it matches exactly (GitHub does this). Name the action on the button ("Delete pixel-garden"). For everything else, prevent errors with constraints instead of warnings: disable options that can't work, use the right input type, and limit what a field accepts. If an action can be undone, skip the check and offer Undo.

## 6. Hover delay

The first tooltip should wait. After that, the rest should open instantly as people skim. Wait about 500 to 700ms before the first one (Radix defaults to 700ms, VS Code to 500ms), then open neighbouring tooltips with no delay as long as the cursor moves between them within about 300ms (Radix's `skipDelayDuration`). Close on leave right away. Never put anything people need only in a tooltip, since touch screens can't hover.

## 7. Goal gradient

People speed up as they get closer to a goal, so give them a head start. In Kivetz, Urminsky and Zheng's coffee-card study (2006), a 12-stamp card with 2 stamps already filled was finished faster than a 10-stamp card starting empty. In setup checklists, count the steps people have already done (account created, email verified) so the bar starts partly full. Show the percent and the steps left, and put the shortest remaining task next.

## 8. Spatial model

Screens should have places. Going forward slides the new screen in from the right, and going back slides it out to the right. Sheets and modals come up from the bottom and go back down. Use the platform's own push and pop (about 350ms on iOS) and support the left-edge swipe back. Switching tabs doesn't move through space, so don't slide it. Keep directions the same across the whole app, and mirror them for right-to-left languages.

## 9. Tesler's law

Every task has some complexity that can't be removed. The only question is whether the app carries it or the person does (Larry Tesler). Move it to the app: fill city and state from the ZIP code as soon as the fifth digit is typed, detect the card type from the first digits, default the country from the locale, and accept pasted addresses. Always let people change what was filled in.

## 10. Sticky headers

Pin the section title to the top so people always know where they are in a long list. Use `position: sticky; top: 0` on each section header so the next header pushes the current one off, like iOS Contacts. Give stuck headers a solid background so rows don't show through, and keep them short so they don't eat the screen on mobile. Add the index strip on the right when the list is alphabetical and longer than a few screens.

## 11. Feedforward

Show the result before people commit. Word's Live Preview restyles the selected text as you hover over each font, and only applies it on click. Drop zones should highlight while something is dragged over them, sliders should show the value live, and buttons should say what will happen ("Delete 3 files", not "OK"). Undo the preview the moment the pointer leaves.

## 12. Fling

A quick flick should close a sheet even if it barely moved. Close on distance or speed, whichever comes first: past about 25% of the sheet's height, or released downward faster than about 0.4px per ms (Vaul's defaults). Otherwise spring it back up. Continue the close animation from the release velocity so it doesn't stall. Keep a visible close button too, since not everyone swipes.

## 13. Spinner delay

Fast loads shouldn't flash a spinner. Wait about 300ms before showing one (GitHub's Primer `Spinner` with `delay="short"`), so anything faster just appears. Once a spinner is showing, keep it up for at least about 500ms so it doesn't blink on and off. Keep the old content in place while the new content loads instead of blanking the screen.

## 14. Common region

Things inside the same box read as one group (Palmer, 1992). Give each plan, card or setting group its own background or border, and keep the padding inside the box bigger than the gap between boxes. Use one level of boxes, two at most. A box inside a box inside a box stops meaning anything.

## 15. Recognition

Show the options instead of making people remember them (Nielsen's sixth heuristic). Put frequent and recent choices in reach, like Slack's row of frequently used reactions above the menu. Use visible menus, autocomplete and recent searches over typed commands and codes. Keep shortcuts and typed commands as a faster path for experts, never the only one.

## 16. Signifiers

Give a small hint so people know what's possible (Don Norman). Drag handles on sheets, chevrons on rows that open, a cut-off last card on a row that scrolls. When a tap misses a gesture, answer it with a hint instead of nothing: from iOS 5.1 to iOS 7, tapping the lock screen camera made the screen jump up and bounce, showing that it slides up. Hints should be small and short (about 300 to 500ms) and never block the screen.

## 17. Proximity

Keep related things close and push everything else away. Space inside a group should be at most half the space between groups (for example 4 to 8px inside a result, 24 to 32px between results). A label belongs closer to its own field than to the field above it. Google draws no lines between search results, so spacing alone shows where each one ends.

## 18. Postel's law

Be liberal in what you accept and strict in what you send. Accept phone numbers typed as "613.555 0199", "(613) 555-0199" or "+1 613 555 0199", strip everything but the digits, then show it back in one clean format. Accept dates like "tom 5pm" or "next fri". Reject input only when the meaning is wrong, never because of spaces, dashes, dots or case. Store one normalized format.

## 19. Aesthetic-usability

People find good-looking interfaces easier to use, even when they work the same (Kurosu and Kashimura, 1995). Polish the actions people use most: Twitter's 2015 like heart swells and bursts where the old star just turned yellow. Beauty also hides problems, so in usability tests watch what people do, not just what they say.

## Quick checks before you ship

- Does every swipe land on a whole card, and does every list reorder by sliding?
- Are the main things where other apps put them?
- Does anything that can't be undone need its name typed first?
- Do fast loads skip the spinner, and do slow ones name the work?
- Is the app filling in what it can, and accepting input however it's typed?
- Can people see the result before they commit?
- Does it still work with `prefers-reduced-motion` turned on?
