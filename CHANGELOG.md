# Changelog

Notable changes to `@lekoala/slot-picker` are documented here. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.1] — 2027-01-02

### Fixed

- Superseded or aborted source loads now resolve to `null` when their stale promise rejects,
  including ordinary failures and `AbortError`; stale `next()` failures follow the same rule,
  while the latest failure still rejects.
- Bounded `previous()`/`next()` navigation keeps full non-overlapping moves whenever possible,
  but may align on a boundary with an overlapping window when needed so every projectable day
  remains reachable through the built-in arrows.
- `goTo()` on a hidden upper-bound date now consults the last projectable day before it instead
  of leaving the current window unrelated.
- Slot validation now rejects an empty or `null` `end` instead of accepting a value outside the
  canonical `HH:mm` contract.

## [0.2.0] — 2026-12-28

### Added

- `more-display="text"` (and `configure({ moreDisplay: "text" })`) adds the localized show more/less label next to the chevron while keeping the compact icon-only presentation as the default.

### Changed

- The home shortcut is now a compact icon button nested in the previous-navigation rail instead of a text row below the picker.
- The show more/less control is an accessible chevron button following the collapse pattern used by `@lekoala/date-picker`.

### Removed

- The bottom shortcuts row and its `--sp-shortcuts-block-size` theming hook are removed with the move to the compact home rail.

### Fixed

- Navigation keeps the height currently on screen as a temporary minimum while availability loads, then releases it once the response can adjust the layout.
- The show more/less touch target now follows the slot height, and returning home through an asynchronous source keeps keyboard focus intent until the destination slots are rendered without overriding focus deliberately moved while loading.

## [0.1.3] — 2026-12-28

### Added

- A booking flow demo covering date jump, availability feedback and confirmation.

### Changed

- The documented toolchain is Bun 1.5.0, with current dependencies.
- Releases are cut by one explicit script that verifies, rebuilds, bumps, tags and publishes in a consistent order; it can also finalize a version already prepared in a release PR without adding an empty commit.

### Fixed

- Civil-date arithmetic remains exact for years `0000` through `0099`; date and time comparisons no longer depend on locale collation.
- Invalid locales fall back through the documented language chain instead of throwing, missing message overrides no longer erase defaults, and malformed slot or notice data is rejected.
- Responsive first rendering waits for the measured capacity instead of loading the full window twice; reconnects keep the measured width.
- External `active-date` writes publish a consistent `daychange`, disconnected elements do not emit premature state, and a disabled slot never renders as selected.
- Keyboard movement updates the roving tab stop in place instead of rebuilding the projection, and repeated date formatting reuses cached `Intl` formatters.
- `goToNextAvailability()` handles source rejection and abortion as load state, never follows a backwards proposal, and keeps the original rejection in `loaderror` even when it is falsy.
- Narrow empty columns render an en dash while keeping the complete empty-day sentence available to assistive technology.
- Dates still loading or whose load failed no longer read as empty; only dates answered by the latest successful source response may be treated as known-empty.
- Day strips reserve one line for an unknown count, and the home shortcut reservation follows the configured gap or collapses fully with `--sp-shortcuts-block-size: 0`.
- A bare `bun test` no longer discovers the Playwright browser specs, which remain dedicated to `bun run test:browser`.

## [0.1.2] — 2026-09-21

### Changed

- Version-only release metadata update; no component behavior changed.

## [0.1.1] — 2026-09-21

### Added

- `hiddenDays` removes weekdays from the calendar projection while `closed` remains the business state of an actual date.
- The public projection helpers expose hidden-day-aware range stepping and clamping.

### Changed

- `day-count` now consistently counts columns rather than civil days: hidden weekdays widen the civil source envelope instead of consuming columns.
- Navigation steps by projected days, keeping the same column capacity across windows and bounds.
- The demo and prebuilt `dist` assets are published with the package.

### Fixed

- Slots remain bounded inside narrow day columns, including when a theme adds an icon next to the time.
- The slot time is wrapped in `.sp-slot-time`, giving themes an in-flow hook that stays adjacent to the time without widening the column.
- Browser tests and demo behavior cover the corrected column sizing.

## [0.1.0] — 2026-09-17

### Added

- First public release of the `<slot-picker>` Web Component.
- Column and day layouts for normalized civil-date slot data, with synchronous assignment or an abortable asynchronous source.
- Range navigation with `min`/`max`, `home-date`, `goTo()`, `previous()`, `next()` and `goToNextAvailability()`.
- Responsive column capacity driven by the component width.
- Keyboard navigation with one roving tab stop and explicit `slotactivate` activation.
- Closed days, day notices, slot descriptions and neutral `data-tone` presentation hooks.
- Collapsed rows with stable reserved height and show more/less controls.
- Localized interface message packs and `Intl` date formatting.
- Light-DOM theming through CSS custom properties and logical properties.

[0.2.1]: https://github.com/lekoala/slot-picker/compare/0.2.0...0.2.1
[0.2.0]: https://github.com/lekoala/slot-picker/compare/0.1.3...0.2.0
[0.1.3]: https://github.com/lekoala/slot-picker/compare/0.1.2...0.1.3
[0.1.2]: https://github.com/lekoala/slot-picker/compare/0.1.1...0.1.2
[0.1.1]: https://github.com/lekoala/slot-picker/compare/0.1.0...0.1.1
[0.1.0]: https://github.com/lekoala/slot-picker/releases/tag/0.1.0
