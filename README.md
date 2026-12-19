# LogStream 50K (Lite) - Zero-Jank Virtualized Terminal

A Pure Vanilla HTML5, CSS3, and ES6+ JavaScript log inspector built for **Script Wars 2026 (Task #04)** that loads 50,000 initial server logs plus a 25 logs/sec live stream while strictly capping `.log-row` DOM nodes at `<= 60` at all times.

## Preview

### Desktop (`1280x800` - Filtered to `ERROR`, Keyword `"timeout"` + Sparkline)
![LogStream 50K Desktop](./screenshots/desktop.png)

### Mobile (`390x844`)
![LogStream 50K Mobile](./screenshots/mobile.png)

## Features Implemented

- **Checkpoint 1 - Virtualized List & Hard DOM Cap (`<= 60` `.log-row` nodes):**
  - Pre-allocates a fixed pool of `60` reusable `.log-row` DOM elements in `buildRowPool()` (`app.js`), renders via `translate3d(0, offsetY, 0)` inside `#logSpacer` (`totalFiltered * 32px`), batches streaming updates via `requestAnimationFrame` (`scheduleRender()`), provides a **Pause / Resume Stream** toggle, and updates live **Total Logs**, **Filtered**, and **DOM Nodes** telemetry.
- **Checkpoint 2 - Sticky Auto-Scroll, Filtering & Jump-to-Match:**
  - Automatically follows tail when pinned to the bottom, immediately pauses auto-scroll and reveals **Jump to Latest** on upward user scroll, filters across both 50K historical and live incoming logs by severity (`INFO`, `WARN`, `ERROR`, `DEBUG`), and provides live highlighted search with **Prev Match** / **Next Match** (`Enter` / `Shift+Enter`).
- **Optional Features & Security:**
  - **Regex Mode (`.*`)** with safe invalid-regex error feedback (`compileSearchMatcher()` in `log-engine.js`).
  - **Live Error/Warn Sparkline** rendered onto `<canvas id="sparklineCanvas">` every 500ms.
  - **XSS-Safe Rendering:** Zero `innerHTML`; every log cell and `<mark>` highlight is built using `textContent` and `document.createTextNode` (`renderSafeHighlighted()`).

---

## README Questions

### Question 01
> Show me how you update `.log-row` elements on scroll. Are you reusing a fixed pool of nodes or re-rendering the visible slice, and how do you guarantee it never goes above 60 nodes even if I zoom out?

1. **Fixed Pool of 60 Nodes (`buildRowPool` + `renderViewport` in `app.js`):**
   We allocate a fixed pool of `MAX_DOM_POOL = 60` `.log-row` DOM elements **once** at startup in `buildRowPool()`. On every scroll tick or `requestAnimationFrame` render (`renderViewport()`), zero DOM nodes are created or destroyed: the loop iterates `for (let slot = 0; slot < MAX_DOM_POOL; slot++)`, hides unused slots (`row.hidden = true`), positions `#logContent` via `translate3d(0, range.offsetY, 0)`, and updates `textContent` + severity classes directly on those existing 60 nodes.
2. **Hard Guarantee Under Browser Zoom-Out (`getVisibleRange` in `log-engine.js`):**
   Because `buildRowPool()` only ever inserts 60 `.log-row` elements and `getVisibleRange()` clamps the active slice to `maxPool = 60` (`if (visibleRows >= maxPool)` clamps `end = Math.min(totalCount, start + maxPool)` and omits extra overscan), zooming out to `25%` or stretching the viewport height cannot spawn a 61st `.log-row` node: `document.querySelectorAll('.log-row').length` stays strictly `<= 60` at all times.

---

### Question 02
> While 25 new logs are coming in every second, how does your code know the difference between me scrolling up and your own auto-scroll? Also, how does "Next Match" figure out the exact `scrollTop` when a level filter is turned on?

1. **Distinguishing User Scroll-Up from Programmatic Auto-Scroll (`app.js`):**
   Instead of a fragile boolean flag that can race with 25/sec stream writes, `renderViewport()` and `jumpToLatest()` record the exact scroll destination in `state.programmaticTargetTop = els.logViewport.scrollTop` right after assigning `scrollTop`.
   Inside `#logViewport`'s `'scroll'` listener:
   - If `state.programmaticTargetTop !== null && Math.abs(currentTop - state.programmaticTargetTop) <= 4`, the event came from our own programmatic jump, so we clear `programmaticTargetTop` and leave `state.autoScroll` intact.
   - Any other scroll event checks `currentTop < state.lastScrollTop - 1 || distanceFromBottom > ROW_HEIGHT * 1.5` and immediately sets `state.autoScroll = false` (revealing **Jump to Latest**). Scrolling back within `1.5` rows of the bottom re-enables `state.autoScroll = true`.

2. **Computing Exact `scrollTop` for `Next Match` When a Level Filter Is Active:**
   `rebuildFilteredAndMatches()` (`app.js`) maintains `state.filteredIndices` (mapping visible filtered row position `0 .. N-1` -> master log index) and `state.matchFilteredPositions`, which stores the **filtered row index `fIdx`** (not the raw master `allLogs` index!).
   When **Next Match** is clicked, `jumpToMatch(1)` reads `targetFilteredIdx = state.matchFilteredPositions[state.activeMatchCursor]` and passes it to `computeMatchScrollTop(targetFilteredIdx, ROW_HEIGHT, viewportHeight, filteredIndices.length)` (`log-engine.js`):
   ```js
   const rawTop = filteredIndex * rowHeight - Math.floor(viewportHeight / 2) + Math.floor(rowHeight / 2);
   ```
   Because `filteredIndex` counts only currently visible severity-filtered rows and every row has fixed `ROW_HEIGHT = 32px`, `filteredIndex * 32` lands directly on the matched row inside the filtered virtual container.

---

## Run Locally

Serve the repository root over any static HTTP server:

```bash
python3 -m http.server 8080
```

Open `http://127.0.0.1:8080/` in your browser.
