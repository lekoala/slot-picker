import { civilDates, compareDates, isDateValue, todayValue } from "./date.js";
import { resolveLocale, resolveMessages } from "./messages.js";
import {
  clampDate,
  clampStart,
  collapsedDays,
  ensureVisible,
  hasDayContent,
  isSlotValue,
  MAX_DAY_COUNT,
  moveFocus,
  normalizeBreakpoints,
  normalizeDays,
  normalizeHiddenDays,
  projectDates,
  RESPONSIVE_BREAKPOINTS,
  rangeDetail,
  resolveActiveDate,
  resolveVisibleDayCount,
  slotValue,
  stepStart,
  visibleDays,
} from "./model.js";
import { SlotSourceController } from "./source.js";
import { renderColumns } from "./views/columns.js";
import { renderDay } from "./views/day.js";
import { escapeAttr, escapeHtml, rangeEmpty } from "./views/shared.js";

const PREV_ICON =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4 6.5 10l6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NEXT_ICON =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 4 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const HOME_ICON =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5v10M15 5l-6 5 6 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const MORE_ICON =
  '<svg viewBox="0 0 20 16" aria-hidden="true"><path d="m3 10 7-4 7 4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** Attributes that change the resolved visible range. */
const RANGE_ATTRIBUTES = new Set(["start", "min", "max", "day-count", "responsive"]);

/** @typedef {import("./model.js").SlotDay} SlotDay */
/** @typedef {"up"|"down"|"left"|"right"|"home"|"end"} FocusDirection */
/** @typedef {{minWidth:number,dayCount:number}} ResponsiveBreakpoint */
/**
 * @typedef {Partial<{
 *   min: string,
 *   max: string,
 *   start: string,
 *   dayCount: number,
 *   layout: "columns"|"day",
 *   value: string,
 *   maxVisibleRows: number,
 *   moreDisplay: "icon"|"text",
 *   responsive: boolean,
 *   homeDate: string|null,
 *   responsiveBreakpoints: ResponsiveBreakpoint[]|null,
 *   hiddenDays: number[]|null,
 * }>} ConfigureOptions
 */

/**
 * Inline appointment slot chooser.
 *
 * Canonical public values:
 * - dates: YYYY-MM-DD
 * - times: HH:mm
 * - value: YYYY-MM-DDTHH:mm
 *
 * State:
 * - dayCount: consumer's maximum intention, counted in columns
 * - hiddenDays: weekdays that are never a column (calendar structure)
 * - visibleDayCount: capacity actually resolved from bounds + width
 * - start/range: first and last projected day; the civil envelope between
 *   them may be wider than `dayCount` when weekdays are hidden
 * - activeDate: consulted day
 * - focusedValue: keyboard target, never a selection
 * - value: selected local slot value
 * - homeDate: reference date for `goHome()`, unrelated to `min`
 *
 * Invariants:
 * - resize changes the range, never `value`;
 * - navigation changes the range, never `value`;
 * - day activation changes `activeDate`, never `value`;
 * - slot activation changes `activeDate` and `value`;
 * - event order is stable: `rangechange` then `daychange`, then any reload.
 */
export class SlotPickerElement extends HTMLElement {
  static observedAttributes = [
    "start",
    "day-count",
    "min",
    "max",
    "value",
    "active-date",
    "layout",
    "max-visible-rows",
    "expanded",
    "more-display",
    "responsive",
    "home-date",
    "next-availability",
    "notice-display",
    "locale",
    "lang",
  ];

  /** @type {SlotDay[]} */
  #days = [];
  /**
   * Dates covered by the latest successful source response, including omitted
   * dates, which the response thereby answered as empty.
   * @type {Set<string>}
   */
  #answeredDates = new Set();
  /** @type {number[]} */
  #hiddenDays = [];
  #sourceController = new SlotSourceController();
  /** @type {Partial<typeof import("./messages.js").DEFAULT_MESSAGES>|null} */
  #messages = null;
  #loading = false;
  /** @type {unknown} */
  #error = null;
  #focusedValue = "";
  #renderQueued = false;
  #initializing = false;
  #batching = false;
  #connected = false;
  #settingActiveDate = false;
  #pendingFocus = "";
  /** @type {HTMLElement|null} */
  #pendingFocusOrigin = null;
  /** @type {HTMLElement|null} */
  #pendingFocusHolder = null;
  /** @type {ResizeObserver|null} */
  #resizeObserver = null;
  /** @type {number|null} */
  #measuredWidth = null;
  /** @type {ResponsiveBreakpoint[]|null} */
  #breakpoints = null;
  /** @type {{start:string,end:string,dayCount:number}|null} */
  #lastRange = null;
  /** @type {string|null} */
  #lastActiveDate = null;
  /**
   * Range the latest load was requested for. Kept separate from #lastRange so
   * initialization and reconnection can load without faking a range change.
   * @type {string|null}
   */
  #loadedKey = null;
  #loadRequest = 0;
  #loadingBlockSize = 0;

  constructor() {
    super();
    this.addEventListener("click", /** @param {MouseEvent} event */ (event) => this.#onClick(event));
    this.addEventListener("keydown", /** @param {KeyboardEvent} event */ (event) => this.#onKeyDown(event));
  }

  connectedCallback() {
    this.#connected = true;
    this.#initializing = true;
    if (!this.hasAttribute("start")) this.setAttribute("start", todayValue());
    if (!this.hasAttribute("day-count")) this.setAttribute("day-count", "5");
    if (!this.hasAttribute("layout")) this.setAttribute("layout", "columns");
    this.#initializing = false;

    // Without a ResizeObserver the projection width can never be measured
    // accurately; fall back to the host width so `responsive` still resolves.
    // The measured width survives reconnects: re-measuring from `null` would
    // redo the initial full-`dayCount` request on every reconnection.
    if (this.#measuredWidth === null && typeof ResizeObserver === "undefined") {
      this.#measuredWidth = this.getBoundingClientRect().width;
    }
    if (!this.#resizeObserver && typeof ResizeObserver !== "undefined") {
      this.#resizeObserver = new ResizeObserver((entries) => this.#onResize(entries));
    }
    this.#resizeObserver?.observe(this);

    // With `responsive` the capacity is unknown until the observer answers.
    // Committing now would render and fetch the full `dayCount` window, then
    // redo both once measured (double request + layout jump). The first
    // observer callback arrives before the frame paints, so waiting for it
    // keeps a single request with the resolved capacity (U3/U10).
    if (this.responsive && typeof ResizeObserver !== "undefined" && this.#measuredWidth === null) {
      return;
    }
    this.#reconcile({ pinActive: false });
  }

  disconnectedCallback() {
    this.#connected = false;
    this.#sourceController.abort();
    this.#resizeObserver?.disconnect();
    // Reconnecting is a fresh load, even when the range is unchanged.
    this.#loadedKey = null;
  }

  /**
   * @param {string} name
   * @param {string|null} oldValue
   * @param {string|null} newValue
   */
  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (this.#initializing || this.#batching) return;
    if (name === "active-date") {
      // Internal writes already publish their own event, and a detached
      // element waits for `connectedCallback` to reconcile and publish.
      if (this.#connected && !this.#settingActiveDate) this.#adoptActiveDate();
      return;
    }
    if (RANGE_ATTRIBUTES.has(name)) this.#reconcile({ pinActive: name !== "start" });
    else this.#queueRender();
  }

  get start() {
    const value = this.getAttribute("start") || todayValue();
    return isDateValue(value) ? value : todayValue();
  }

  set start(value) {
    if (!isDateValue(value)) throw new TypeError("start must be YYYY-MM-DD");
    const count = this.visibleDayCount;
    this.setAttribute(
      "start",
      count > 0 ? clampStart(value, this.min, this.max, count, this.#hiddenDays) : value,
    );
  }

  get dayCount() {
    const value = Number.parseInt(this.getAttribute("day-count") || "5", 10);
    return Number.isFinite(value) ? Math.max(1, Math.min(MAX_DAY_COUNT, value)) : 5;
  }

  /** @param {number} value */
  set dayCount(value) {
    const numeric = Number(value);
    const next = Number.isFinite(numeric) ? Math.max(1, Math.min(MAX_DAY_COUNT, Math.trunc(numeric))) : 5;
    this.setAttribute("day-count", String(next));
  }

  /**
   * Weekdays that are never rendered as a column, as `Date#getDay` indexes
   * (`[0, 6]` hides the weekend). Calendar structure, resolved before any
   * data is loaded, so `dayCount` keeps meaning "columns": hidden weekdays
   * widen the civil envelope handed to the source instead of eating a column.
   * Never confused with `closed`, which is the state of a real date.
   * @returns {number[]}
   */
  get hiddenDays() {
    return [...this.#hiddenDays];
  }

  /** @param {readonly number[]|null} value */
  set hiddenDays(value) {
    this.#hiddenDays = normalizeHiddenDays(value);
    if (!this.isConnected || this.#batching) return;
    this.#reconcile({ pinActive: true });
  }

  /**
   * Capacity requested before the bounds: the consumer's intention narrowed
   * by the responsive ladder. Step 1 of the pipeline.
   */
  #requestedDayCount() {
    if (!this.responsive || this.#measuredWidth === null) return this.dayCount;
    return resolveVisibleDayCount(
      this.dayCount,
      this.#measuredWidth,
      this.#breakpoints ?? RESPONSIVE_BREAKPOINTS,
    );
  }

  /**
   * Step 2, and the single source of truth for everything downstream: the
   * civil dates actually projected as columns. `range`, `activeDate`,
   * navigation, rendering and loading all read this, so they can never
   * disagree on what a "day" is.
   * @returns {string[]}
   */
  #projection() {
    return projectDates(this.start, this.#requestedDayCount(), this.#hiddenDays, this.min, this.max);
  }

  /**
   * Capacity actually resolved from `dayCount`, the width and the bounds.
   * @see dayCount for the consumer's intention.
   */
  get visibleDayCount() {
    return this.#projection().length;
  }

  get responsive() {
    return this.hasAttribute("responsive");
  }

  set responsive(value) {
    this.toggleAttribute("responsive", Boolean(value));
  }

  /** @returns {readonly ResponsiveBreakpoint[]} */
  get responsiveBreakpoints() {
    return this.#breakpoints ?? RESPONSIVE_BREAKPOINTS;
  }

  /** @param {ResponsiveBreakpoint[]|null} value */
  set responsiveBreakpoints(value) {
    this.#breakpoints = value?.length ? normalizeBreakpoints(value) : null;
    if (!this.isConnected || this.#batching) return;
    this.#reconcile({ pinActive: true });
  }

  get min() {
    const value = this.getAttribute("min");
    return value && isDateValue(value) ? value : "";
  }

  set min(value) {
    if (!value) this.removeAttribute("min");
    else if (isDateValue(value)) this.setAttribute("min", value);
    else throw new TypeError("min must be YYYY-MM-DD");
  }

  get max() {
    const value = this.getAttribute("max");
    return value && isDateValue(value) ? value : "";
  }

  set max(value) {
    if (!value) this.removeAttribute("max");
    else if (isDateValue(value)) this.setAttribute("max", value);
    else throw new TypeError("max must be YYYY-MM-DD");
  }

  /**
   * Canonical selection. A malformed attribute (markup is not guaranteed to be
   * valid) reads as empty instead of breaking the upgrade; the property setter
   * still rejects it explicitly.
   */
  get value() {
    const value = this.getAttribute("value") || "";
    return isSlotValue(value) ? value : "";
  }

  set value(value) {
    if (!value) {
      this.removeAttribute("value");
      return;
    }
    if (isSlotValue(value)) this.setAttribute("value", value);
    else throw new TypeError("value must be a valid YYYY-MM-DDTHH:mm or empty");
  }

  get activeDate() {
    const dates = this.#projection();
    if (!dates.length) return "";
    return resolveActiveDate(dates, this.getAttribute("active-date") || "");
  }

  set activeDate(value) {
    if (!value) this.removeAttribute("active-date");
    else if (isDateValue(value)) this.setAttribute("active-date", value);
    else throw new TypeError("active-date must be YYYY-MM-DD or empty");
  }

  /** Reference date used by `goHome()`. Never confused with `min`. */
  get homeDate() {
    const raw = this.getAttribute("home-date") || "";
    if (isDateValue(raw)) return raw;
    return this.min || todayValue();
  }

  set homeDate(value) {
    if (!value) this.removeAttribute("home-date");
    else if (isDateValue(value)) this.setAttribute("home-date", value);
    else throw new TypeError("home-date must be YYYY-MM-DD or empty");
  }

  get layout() {
    const value = this.getAttribute("layout") || "columns";
    return value === "day" ? "day" : "columns";
  }

  set layout(value) {
    if (value !== "columns" && value !== "day") throw new TypeError('layout must be "columns" or "day"');
    this.setAttribute("layout", value);
  }

  /**
   * Notice projection strategy:
   * - `action` (default) renders only an accessible control that emits
   *   `noticeactivate`, so the application owns the detailed presentation;
   * - `inline` additionally renders the readable notice content, which stays
   *   non-interactive;
   * - `none` renders nothing.
   */
  get noticeDisplay() {
    const value = this.getAttribute("notice-display");
    return value === "inline" || value === "none" ? value : "action";
  }

  set noticeDisplay(value) {
    if (value !== "inline" && value !== "action" && value !== "none") {
      throw new TypeError('notice-display must be "inline", "action" or "none"');
    }
    this.setAttribute("notice-display", value);
  }

  get expanded() {
    return this.hasAttribute("expanded");
  }

  set expanded(value) {
    this.toggleAttribute("expanded", Boolean(value));
  }

  /**
   * Show-more control presentation. `icon` keeps the compact chevron-only
   * default; `text` adds the localized visible label next to that chevron.
   */
  get moreDisplay() {
    return this.getAttribute("more-display") === "text" ? "text" : "icon";
  }

  set moreDisplay(value) {
    if (value !== "icon" && value !== "text") throw new TypeError('more-display must be "icon" or "text"');
    this.setAttribute("more-display", value);
  }

  get maxVisibleRows() {
    const value = Number.parseInt(this.getAttribute("max-visible-rows") || "5", 10);
    return Number.isFinite(value) ? Math.max(1, value) : 5;
  }

  set maxVisibleRows(value) {
    const numeric = Number(value);
    const next = Number.isFinite(numeric) ? Math.max(1, Math.trunc(numeric)) : 5;
    this.setAttribute("max-visible-rows", String(next));
  }

  /** @returns {SlotDay[]} */
  get days() {
    return this.#days.map((day) => ({ ...day, slots: day.slots.map((slot) => ({ ...slot })) }));
  }

  /** @param {SlotDay[]} value */
  set days(value) {
    this.#days = normalizeDays(value);
    this.#error = null;
    this.#queueRender();
  }

  /** @param {import("./source.js").SlotSource|null} source */
  set source(source) {
    this.#sourceController.source = source;
    this.#answeredDates = new Set();
    if (this.isConnected) this.#load();
  }

  get source() {
    return this.#sourceController.source;
  }

  /**
   * Instance overrides only. Global defaults from `setDefaultMessages()` are
   * resolved at render time, so they also reach already-created instances.
   * Non-string overrides are ignored, so a missing translation key never
   * wipes out an accessible default.
   * @param {Partial<typeof import("./messages.js").DEFAULT_MESSAGES>|null} value
   */
  set messages(value) {
    this.#messages = value ? { ...value } : null;
    this.#queueRender();
  }

  /** Resolved effective messages (defaults + globals + instance overrides). */
  get messages() {
    return { ...resolveMessages(this.#messages) };
  }

  /**
   * Locale used for `Intl` formatting. `locale` wins over the native `lang`,
   * then the document language, then the browser language.
   * Resolved through the same chain with `Intl.getCanonicalLocales`, so an
   * invalid tag (for example `"en_US"`) falls back instead of throwing
   * inside `#render` and emptying the component.
   */
  get locale() {
    return resolveLocale(
      this.getAttribute("locale") || "",
      this.lang || "",
      (typeof document !== "undefined" && document.documentElement.lang) || "",
      (typeof navigator !== "undefined" && navigator.language) || "",
      "en",
    );
  }

  set locale(value) {
    if (!value) this.removeAttribute("locale");
    else this.setAttribute("locale", value);
  }

  /**
   * Resolved visible range: first projected day, last projected day, and the
   * number of columns. Empty and invalid when the count is 0. The civil
   * envelope `start`..`end` is what the source must load and may be wider
   * than `dayCount`.
   */
  get range() {
    return rangeDetail(this.#projection());
  }

  previous() {
    this.#navigate(-1);
  }

  next() {
    this.#navigate(1);
  }

  /**
   * Bring `date` into the visible range and consult it.
   * Event order: `rangechange` then `daychange`.
   * @param {string} date
   * @returns {string} the resolved active date, or "" when the range is invalid
   */
  goTo(date) {
    if (!this.visibleDayCount) return "";
    const target = isDateValue(date) ? clampDate(date, this.min, this.max) : this.start;
    this.#mutate(() => this.#moveTo(target));
    this.#commit();
    return this.activeDate;
  }

  /** Return to the reference window. Distinct from `min` and from `previous()`. */
  goHome() {
    return this.goTo(this.homeDate);
  }

  /**
   * Ask the source (or, failing that, the `nextrequest` event) for the next
   * known availability beyond the visible range. Never merged with `next()`.
   * @param {{after?:string}} [options]
   * @returns {Promise<string|null>}
   */
  async goToNextAvailability(options = {}) {
    if (!this.visibleDayCount) return null;
    const after = options.after ?? this.range.end;
    if (this.#sourceController.hasNext) {
      let date;
      try {
        date = await this.#sourceController.next({ after });
      } catch (error) {
        // A failing `next()` must behave like a failing `load()`: publish
        // the error state and emit `loaderror` instead of escaping as an
        // unhandled rejection from the availability button.
        if (error instanceof DOMException && error.name === "AbortError") return null;
        this.#error = { reason: error };
        this.#queueRender();
        this.dispatchEvent(
          new CustomEvent("loaderror", { detail: { ...this.range, after, kind: "next", error } }),
        );
        return null;
      }
      // The contract is a date after `after`: an older proposal is a source
      // bug and must never move the window backwards.
      if (date && isDateValue(date) && compareDates(date, after) > 0) {
        // Return the destination actually reached: `goTo` clamps to bounds, so
        // the source proposal may differ from the resolved active date.
        return this.goTo(date) || null;
      }
      return null;
    }
    this.dispatchEvent(new CustomEvent("nextrequest", { detail: { after } }));
    return null;
  }

  /**
   * Apply several settings as one transaction: no intermediate load or event.
   * @param {ConfigureOptions} [options]
   */
  configure(options = {}) {
    // Validate every option before mutating anything: a rejected transaction
    // must leave the component exactly as it was, not partially applied.
    this.#validateConfigure(options);
    this.#mutate(() => {
      if (options.min !== undefined) this.min = options.min;
      if (options.max !== undefined) this.max = options.max;
      // `start` is written raw: the property setter would clamp against the
      // *previous* capacity, and near `max` that pushback is never undone
      // once `dayCount`/`hiddenDays` shrink the window. The trailing
      // `#reconcile` clamps once with the final capacity instead.
      if (options.start !== undefined) this.setAttribute("start", options.start);
      if (options.dayCount !== undefined) this.dayCount = options.dayCount;
      if (options.layout !== undefined) this.layout = options.layout;
      if (options.value !== undefined) this.value = options.value;
      if (options.maxVisibleRows !== undefined) this.maxVisibleRows = options.maxVisibleRows;
      if (options.moreDisplay !== undefined) this.moreDisplay = options.moreDisplay;
      if (options.responsive !== undefined) this.responsive = options.responsive;
      if (options.homeDate !== undefined) this.homeDate = options.homeDate ?? "";
      if (options.responsiveBreakpoints !== undefined)
        this.responsiveBreakpoints = options.responsiveBreakpoints;
      if (options.hiddenDays !== undefined) this.hiddenDays = options.hiddenDays;
    });
    // An explicit start wins over the previous active-day anchor; only the
    // other options preserve the consulted day.
    this.#reconcile({ pinActive: options.start === undefined });
  }

  /**
   * Mirror the option setters without touching state, so `configure()` can
   * fail closed. Options that only coerce (dayCount, maxVisibleRows,
   * responsive) need no check.
   * @param {ConfigureOptions} options
   */
  #validateConfigure(options) {
    if (options.min && !isDateValue(options.min)) throw new TypeError("min must be YYYY-MM-DD");
    if (options.max && !isDateValue(options.max)) throw new TypeError("max must be YYYY-MM-DD");
    if (options.start !== undefined && !isDateValue(options.start)) {
      throw new TypeError("start must be YYYY-MM-DD");
    }
    if (options.layout !== undefined && options.layout !== "columns" && options.layout !== "day") {
      throw new TypeError('layout must be "columns" or "day"');
    }
    if (
      options.moreDisplay !== undefined &&
      options.moreDisplay !== "icon" &&
      options.moreDisplay !== "text"
    ) {
      throw new TypeError('moreDisplay must be "icon" or "text"');
    }
    if (options.value && !isSlotValue(options.value)) {
      throw new TypeError("value must be a valid YYYY-MM-DDTHH:mm or empty");
    }
    if (options.homeDate && !isDateValue(options.homeDate)) {
      throw new TypeError("homeDate must be YYYY-MM-DD or empty");
    }
    if (options.responsiveBreakpoints != null && !Array.isArray(options.responsiveBreakpoints)) {
      throw new TypeError("responsiveBreakpoints must be an array or null");
    }
    if (options.hiddenDays !== undefined) normalizeHiddenDays(options.hiddenDays);
  }

  async reload() {
    await this.#load();
  }

  /**
   * Move one window, counted in projected days: the adjacent window keeps the
   * same number of columns.
   * @param {1|-1} direction
   */
  #navigate(direction) {
    const dates = this.#projection();
    if (!dates.length) return;
    const next = stepStart(dates, direction, this.#hiddenDays, this.min, this.max);
    if (!next || next === this.start) return;
    this.#mutate(() => this.setAttribute("start", next));
    this.#commit();
  }

  /**
   * Move the window just enough to make `target` visible.
   * @param {string} target
   */
  #moveTo(target) {
    const count = this.#requestedDayCount();
    const nextStart = ensureVisible(this.start, count, target, this.min, this.max, this.#hiddenDays);
    if (nextStart !== this.getAttribute("start")) this.setAttribute("start", nextStart);
    const dates = projectDates(nextStart, count, this.#hiddenDays, this.min, this.max);
    const nextActive = resolveActiveDate(dates, target);
    if (this.getAttribute("active-date") !== nextActive) this.setAttribute("active-date", nextActive);
  }

  /**
   * @param {() => void} fn
   */
  #mutate(fn) {
    const wasBatching = this.#batching;
    this.#batching = true;
    try {
      fn();
    } finally {
      this.#batching = wasBatching;
    }
  }

  /**
   * Single reconciliation pass: normalize -> resolve count -> clamp/ensure
   * visible -> commit (render + load + events).
   * @param {{pinActive?:boolean,reload?:boolean}} [options]
   */
  #reconcile(options = {}) {
    const pinActive = options.pinActive ?? true;
    const reload = options.reload ?? true;
    const wasBatching = this.#batching;
    this.#batching = true;
    try {
      const count = this.#requestedDayCount();
      const invalid = this.visibleDayCount === 0;
      this.toggleAttribute("data-invalid-range", invalid);
      if (!invalid) {
        const rawActive = this.getAttribute("active-date") || "";
        const previous = this.#lastRange;
        // Resolve the anchor against the *previous* range so a shrink cannot
        // clamp the consulted day to the new, shorter end before we move start.
        let anchor = this.start;
        if (pinActive) {
          if (previous?.dayCount && isDateValue(rawActive)) {
            anchor = clampDate(rawActive, previous.start, previous.end);
          } else if (isDateValue(rawActive)) {
            anchor = rawActive;
          } else if (previous?.start) {
            anchor = previous.start;
          }
        }
        const nextStart = ensureVisible(this.start, count, anchor, this.min, this.max, this.#hiddenDays);
        if (nextStart !== this.getAttribute("start")) this.setAttribute("start", nextStart);
        if (pinActive && isDateValue(anchor)) {
          const dates = projectDates(nextStart, count, this.#hiddenDays, this.min, this.max);
          const nextActive = resolveActiveDate(dates, anchor);
          if (this.getAttribute("active-date") !== nextActive) this.setAttribute("active-date", nextActive);
        }
      }
    } finally {
      this.#batching = wasBatching;
    }
    if (wasBatching) return;
    this.#commit({ reload });
  }

  /**
   * Publish state: render, then `rangechange`, `daychange`, then reload.
   * @param {{reload?:boolean}} [options]
   */
  #commit(options = {}) {
    const reload = options.reload ?? true;
    const range = this.range;
    const count = this.visibleDayCount;
    const active = count ? this.activeDate : "";
    const previousRange = this.#lastRange;
    const first = previousRange === null;
    const rangeChanged =
      first ||
      range.start !== previousRange.start ||
      range.end !== previousRange.end ||
      range.dayCount !== previousRange.dayCount;
    const activeChanged = !first && this.#lastActiveDate !== null && active !== this.#lastActiveDate;
    this.#lastRange = range;
    this.#lastActiveDate = active;
    this.#queueRender();
    // Attribute changes during upgrade still prime the resolved range and the
    // deferred render (the responsive first load relies on both), but a
    // disconnected element must not emit or touch a source. The render
    // microtask re-checks `isConnected`; `connectedCallback` publishes state.
    if (!this.#connected) return;
    if (!first && rangeChanged) this.dispatchEvent(new CustomEvent("rangechange", { detail: range }));
    if (!first && activeChanged) {
      this.dispatchEvent(new CustomEvent("daychange", { detail: { activeDate: active } }));
    }
    if (!count) {
      // An invalid range must invalidate in-flight work: its response would
      // otherwise repaint a range the consumer can no longer see.
      this.#sourceController.abort();
      this.#loadRequest += 1;
      this.#loadedKey = null;
      this.#loading = false;
      this.#error = null;
    } else if (reload && this.#loadedKey !== this.#rangeKey(range)) {
      this.#load();
    }
  }

  /** @param {{start:string,end:string,dayCount:number}} range */
  #rangeKey(range) {
    return `${range.start}|${range.end}|${range.dayCount}`;
  }

  /** @param {ResizeObserverEntry[]} entries */
  #onResize(entries) {
    const entry = entries[entries.length - 1];
    const box = entry?.contentBoxSize?.[0];
    const hostWidth = box ? box.inlineSize : (entry?.contentRect.width ?? 0);
    // Capacity follows the projection's own width, not the host: the nav rail
    // is chrome and must not inflate the resolved day count.
    const width = this.#contentWidth() ?? hostWidth;
    // A deferred first commit (responsive, never measured) must reconcile
    // even when the measured capacity happens to equal `dayCount`: without
    // it the initial render and load would never happen.
    const pendingFirst = this.#lastRange === null;
    const previous = this.visibleDayCount;
    this.#measuredWidth = width;
    if (pendingFirst || this.visibleDayCount !== previous) this.#reconcile({ pinActive: true });
  }

  /** Width actually available to the projection, inside the nav rail. */
  #contentWidth() {
    const content = this.querySelector(".sp-content");
    return content ? content.getBoundingClientRect().width : null;
  }

  /**
   * Adopt an external `active-date` write: resolve it against the current
   * projection, persist the resolved value, and publish `daychange` once.
   * Without this, an external change would stay silent and leave
   * `#lastActiveDate` stale, so the next unrelated commit could emit a late,
   * misleading `daychange`.
   */
  #adoptActiveDate() {
    const dates = this.#projection();
    const raw = this.getAttribute("active-date") || "";
    const resolved = dates.length ? resolveActiveDate(dates, raw) : "";
    const previous = this.#lastActiveDate;
    if (dates.length && raw !== resolved) {
      // Keep the attribute equal to the resolved public state. The nested
      // callback is ignored; this method owns the publication.
      this.#settingActiveDate = true;
      try {
        this.setAttribute("active-date", resolved);
      } finally {
        this.#settingActiveDate = false;
      }
    }
    this.#lastActiveDate = resolved;
    this.#queueRender();
    if (previous !== null && resolved !== previous) {
      this.dispatchEvent(new CustomEvent("daychange", { detail: { activeDate: resolved } }));
    }
  }

  /** @param {string} date @param {boolean} emit */
  #setActiveDate(date, emit = true) {
    const dates = this.#projection();
    if (!dates.length) return;
    const resolved = resolveActiveDate(dates, date);
    const before = this.activeDate;
    if (resolved === before && this.getAttribute("active-date") === resolved) return;
    this.#settingActiveDate = true;
    try {
      this.setAttribute("active-date", resolved);
    } finally {
      this.#settingActiveDate = false;
    }
    this.#lastActiveDate = resolved;
    this.#queueRender();
    if (emit && resolved !== before) {
      this.dispatchEvent(new CustomEvent("daychange", { detail: { activeDate: resolved } }));
    }
  }

  async #load() {
    const request = ++this.#loadRequest;
    if (!this.source || !this.visibleDayCount) {
      // No source or an unusable range: return to a neutral state instead of
      // leaving a stale loading flag or a stale error behind.
      this.#loading = false;
      this.#error = null;
      this.#queueRender();
      return;
    }
    const range = this.range;
    const content = this.querySelector(".sp-content");
    // The navigation render has not run yet: this is still the height the user
    // is looking at. Keep it as the loading floor, then release it with the
    // answer so sparse data can shrink the projection exactly once.
    this.#loadingBlockSize =
      content instanceof HTMLElement ? Number.parseFloat(getComputedStyle(content).blockSize) || 0 : 0;
    this.#loadedKey = this.#rangeKey(range);
    this.#loading = true;
    this.#error = null;
    this.#queueRender();
    this.dispatchEvent(new CustomEvent("loadstart", { detail: range }));

    try {
      const result = await this.#sourceController.load(range);
      // A superseded response must not repaint the current range.
      if (request !== this.#loadRequest || result === null) return;
      const days = Array.isArray(result)
        ? result
        : result && typeof result === "object" && "days" in result
          ? result.days
          : [];
      this.#days = normalizeDays(/** @type {SlotDay[]} */ (days));
      if (request !== this.#loadRequest) return;
      this.#answeredDates = new Set(civilDates(range.start, range.end));
      this.dispatchEvent(new CustomEvent("loadend", { detail: { ...range, days: this.days } }));
    } catch (error) {
      // Stale errors (and stale loading resets) belong to a range nobody asked
      // for anymore: only the latest request may publish.
      if (request !== this.#loadRequest) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      this.#error = { reason: error };
      this.dispatchEvent(new CustomEvent("loaderror", { detail: { ...range, error } }));
    } finally {
      if (request === this.#loadRequest) {
        this.#loading = false;
        this.#queueRender();
      }
    }
  }

  #queueRender() {
    if (this.#renderQueued) return;
    this.#renderQueued = true;
    queueMicrotask(() => {
      this.#renderQueued = false;
      if (this.isConnected) this.#render();
    });
  }

  /** @param {string} selector */
  #setPendingFocus(selector) {
    this.#pendingFocus = selector;
    this.#pendingFocusOrigin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.#pendingFocusHolder = null;
  }

  /** @param {Element} element */
  #focusSelector(element) {
    if (element.classList.contains("sp-slot")) {
      const value = element.getAttribute("data-value") || "";
      return value ? `.sp-slot[data-value="${CSS.escape(value)}"]` : "";
    }
    if (element.classList.contains("sp-strip-day")) {
      const date = element.getAttribute("data-date") || "";
      return date ? `.sp-strip-day[data-date="${CSS.escape(date)}"]` : "";
    }
    if (element.classList.contains("sp-nav-prev")) return ".sp-nav-prev";
    if (element.classList.contains("sp-nav-next")) return ".sp-nav-next";
    if (element.classList.contains("sp-home")) return ".sp-home";
    if (element.classList.contains("sp-range-empty-availability")) return ".sp-range-empty-availability";
    if (element.classList.contains("sp-range-empty-next")) return ".sp-range-empty-next";
    if (element.classList.contains("sp-more-button")) return ".sp-more-button";
    if (element.classList.contains("sp-notice")) {
      const index = element.getAttribute("data-day-index") || "";
      return index ? `.sp-notice[data-day-index="${CSS.escape(index)}"]` : "";
    }
    return "";
  }

  /**
   * The previously focused control vanished (data or range change): fall back
   * to the single roving slot, then to the consulted day control. No heuristic
   * position, and focus is only restored when it was already inside.
   */
  #focusFallback() {
    return this.querySelector('.sp-slot[tabindex="0"]') ?? this.querySelector('.sp-strip-day[tabindex="0"]');
  }

  /**
   * A keyboard move only changes the roving tab stop: the slot markup,
   * selection and active day are unchanged, so rebuilding the projection would
   * be wasted layout work. The next full render still derives its tab stop
   * from `#focusedValue`, so the two paths stay consistent.
   * @param {string} value
   */
  #moveRovingFocus(value) {
    const next = this.querySelector(`.sp-slot[data-value="${CSS.escape(value)}"]`);
    if (!(next instanceof HTMLButtonElement)) return;
    this.#focusedValue = value;
    for (const tabbed of this.querySelectorAll('.sp-slot[tabindex="0"]')) {
      if (tabbed instanceof HTMLElement) tabbed.tabIndex = -1;
    }
    next.tabIndex = 0;
    next.focus({ preventScroll: true });
  }

  /**
   * Days actually handed to a projection: one per projected date, filled in
   * when the source knows nothing about that day. Loaded data never adds or
   * removes a column, so `closed: true` cannot change the grid.
   * @returns {SlotDay[]}
   */
  #projectedDays() {
    return visibleDays(this.#days, this.#projection());
  }

  #render() {
    const focused = document.activeElement;
    const focusedInside = focused instanceof Element && this.contains(focused);
    const fallbackSelector = focusedInside ? this.#focusSelector(focused) : "";
    let pendingSelector = this.#pendingFocus;
    const focusIsPendingOrigin = focused === this.#pendingFocusOrigin;
    const focusMovedInside = focusedInside && focused !== this.#pendingFocusHolder && !focusIsPendingOrigin;
    const focusMovedOutside =
      focused instanceof Element &&
      !focusedInside &&
      focused !== document.body &&
      focused !== document.documentElement;
    if (pendingSelector && (focusMovedInside || focusMovedOutside)) {
      // The automatic fallback is only a temporary holding place. Once the
      // user chooses focus elsewhere, that choice wins over the deferred
      // home-focus restoration.
      this.#pendingFocus = "";
      this.#pendingFocusOrigin = null;
      this.#pendingFocusHolder = null;
      pendingSelector = "";
    }

    const dates = this.#projection();
    const range = rangeDetail(dates);
    const invalid = range.dayCount === 0;
    const days = visibleDays(this.#days, dates);
    // While loading, or after a failure, a projected day the source has not
    // answered for is unknown. It must not read as "no availability".
    const known = new Set([...this.#answeredDates, ...this.#days.map((day) => day.date)]);
    const unknown = new Set(this.#loading || this.#error ? dates.filter((date) => !known.has(date)) : []);
    // Resolve at render time so `setDefaultMessages()` reaches live instances.
    const messages = resolveMessages(this.#messages);
    const locale = this.locale;
    // Navigation is offered when stepping actually moves the window: with
    // hidden weekdays a bound can sit on a day that is never projected, so a
    // civil comparison would enable a button that does nothing.
    const canPrevious =
      !invalid && stepStart(dates, -1, this.#hiddenDays, this.min, this.max) !== range.start;
    const canNext = !invalid && stepStart(dates, 1, this.#hiddenDays, this.min, this.max) !== range.start;

    // A range is "empty" only when the projected days have no meaningful
    // content. A notice or a closed day without slots keeps the projection.
    const empty = !this.#loading && !this.#error && !hasDayContent(days);

    let content;
    let hasOverflow = false;
    if (empty) {
      content = rangeEmpty({
        start: range.start,
        end: range.end,
        invalid,
        canNext,
        nextAvailability: this.hasAttribute("next-availability"),
        locale,
        messages,
      });
    } else if (this.layout === "day") {
      content = renderDay({
        visible: days,
        activeDate: this.activeDate,
        today: todayValue(),
        value: this.value,
        focusedValue: this.#focusedValue,
        noticeDisplay: this.noticeDisplay,
        messages,
        locale,
        unknown,
      }).html;
    } else {
      const rendered = renderColumns({
        visible: days,
        value: this.value,
        focusedValue: this.#focusedValue,
        maxVisibleRows: this.maxVisibleRows,
        expanded: this.expanded,
        noticeDisplay: this.noticeDisplay,
        messages,
        locale,
        unknown,
      });
      content = rendered.html;
      hasOverflow = rendered.hasOverflow;
    }

    // Loading is signalled by `aria-busy` plus a delayed CSS fade, never by a
    // visible status line: the collapsed footprint must not shift. The live
    // text stays available to assistive tech but is visually hidden.
    const status = this.#loading
      ? `<div class="sp-status sp-visually-hidden" role="status">${escapeHtml(messages.loading)}</div>`
      : this.#error
        ? `<div class="sp-status sp-status-error" role="status">${escapeHtml(messages.error)}</div>`
        : "";

    // `home` is a compact rail shortcut to a reference date, not the mirror of
    // `next`. While configured, its slot stays reserved so the button appearing
    // never changes the projection box.
    const homeAvailable = this.hasAttribute("home-date") && !invalid;
    const homeInRange =
      homeAvailable &&
      compareDates(this.homeDate, range.start) >= 0 &&
      compareDates(this.homeDate, range.end) <= 0;

    // Column capacity is resolved before the data: at equal width and bounds
    // it never changes, whatever the source says about those days.
    this.style.setProperty("--_sp-day-count", String(Math.max(1, days.length)));
    this.style.setProperty("--_sp-max-visible-rows", String(this.maxVisibleRows));
    if (this.#loading && this.#loadingBlockSize > 0) {
      this.style.setProperty("--_sp-loading-block-size", `${this.#loadingBlockSize}px`);
    } else {
      this.style.removeProperty("--_sp-loading-block-size");
    }
    // `aria-busy` is the single source of loading state; the fade is pure CSS.
    if (this.#loading) this.setAttribute("aria-busy", "true");
    else this.removeAttribute("aria-busy");
    const moreLabel = this.expanded ? messages.showLess : messages.showMore;
    const moreText =
      this.moreDisplay === "text" ? `<span class="sp-more-label">${escapeHtml(moreLabel)}</span>` : "";
    this.innerHTML = `<div class="sp-shell" data-layout="${this.layout}">
      <div class="sp-projection">
        <div class="sp-rail sp-rail-previous">
          <button type="button" class="sp-nav sp-nav-prev" aria-label="${escapeAttr(messages.previous)}"${canPrevious ? "" : " disabled"}>${PREV_ICON}</button>
          ${
            homeAvailable
              ? `<span class="sp-home-slot">${
                  homeInRange
                    ? ""
                    : `<button type="button" class="sp-home" aria-label="${escapeAttr(messages.home)}" title="${escapeAttr(messages.home)}">${HOME_ICON}</button>`
                }</span>`
              : ""
          }
        </div>
        <div class="sp-content">
          ${status}
          ${content}
          ${
            hasOverflow
              ? `<div class="sp-more"><button type="button" class="sp-more-button" aria-label="${escapeAttr(moreLabel)}" title="${escapeAttr(moreLabel)}" aria-expanded="${this.expanded ? "true" : "false"}">${moreText}${MORE_ICON}</button></div>`
              : ""
          }
        </div>
        <button type="button" class="sp-nav sp-nav-next" aria-label="${escapeAttr(messages.next)}"${canNext ? "" : " disabled"}>${NEXT_ICON}</button>
      </div>
    </div>`;

    const selector = pendingSelector || fallbackSelector;
    if (selector) {
      const exactTarget = this.querySelector(selector);
      const target = exactTarget ?? this.#focusFallback();
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
      if (pendingSelector) {
        // The origin control is allowed exactly once: it is the control whose
        // activation caused this render. Later renders use the holder instead.
        this.#pendingFocusOrigin = null;
        if (exactTarget || !this.#loading) {
          // A pending target can legitimately be absent while the destination
          // range is loading. Only the target itself (or a final render
          // without it) settles the intent.
          this.#pendingFocus = "";
          this.#pendingFocusHolder = null;
        } else {
          this.#pendingFocusHolder = target instanceof HTMLElement ? target : null;
        }
      }
    }
  }

  /** @param {MouseEvent} event */
  #onClick(event) {
    const target = /** @type {Element|null} */ (event.target instanceof Element ? event.target : null);
    if (!target) return;

    if (target.closest(".sp-nav-prev")) return this.previous();
    if (target.closest(".sp-nav-next")) return this.next();
    if (target.closest(".sp-home")) {
      // The shortcut disappears once the reference date is back in range, so
      // hand focus to the roving slot instead of losing it with the button.
      this.#setPendingFocus('.sp-slot[tabindex="0"]');
      return this.goHome();
    }
    if (target.closest(".sp-range-empty-availability")) {
      void this.goToNextAvailability();
      return;
    }
    if (target.closest(".sp-range-empty-next")) return this.next();

    const more = target.closest(".sp-more-button");
    if (more) {
      this.expanded = !this.expanded;
      return;
    }

    const stripDay = target.closest(".sp-strip-day");
    if (stripDay instanceof HTMLButtonElement) {
      const date = stripDay.getAttribute("data-date") || "";
      if (isDateValue(date)) {
        this.#setPendingFocus(`.sp-strip-day[data-date="${CSS.escape(date)}"]`);
        this.#setActiveDate(date);
      }
      return;
    }

    // `noticeactivate` belongs to the explicit control, never to displayed
    // text, so there is no mouse-only activation.
    const notice = target.closest(".sp-notice[data-day-index]");
    if (notice instanceof HTMLElement) {
      const dayIndex = Number(notice.getAttribute("data-day-index"));
      const day = this.#projectedDays()[dayIndex];
      if (day?.notice) {
        this.dispatchEvent(
          new CustomEvent("noticeactivate", {
            detail: { day, notice: day.notice, anchor: notice },
            bubbles: true,
          }),
        );
      }
      return;
    }

    const slotButton = target.closest(".sp-slot");
    if (slotButton instanceof HTMLButtonElement) this.#activateSlot(slotButton);
  }

  /** @param {KeyboardEvent} event */
  #onKeyDown(event) {
    if (!(event.target instanceof HTMLButtonElement)) return;
    const button = event.target;
    if (button.classList.contains("sp-strip-day")) return this.#onStripKeyDown(event);
    if (!button.classList.contains("sp-slot")) return;

    /** @type {Record<string,FocusDirection>} */
    const map = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
      Home: "home",
      End: "end",
    };
    const direction = map[event.key];
    if (!direction) return;
    event.preventDefault();

    const allDays = this.#projectedDays();
    if (this.layout === "day") {
      this.#onPanelKeyDown(event, allDays, direction);
      return;
    }

    // Move focus within the rendered rows only, otherwise the target button
    // does not exist in the DOM and focus would be lost.
    const { days } = collapsedDays(allDays, this.maxVisibleRows, this.expanded);
    const current = {
      dayIndex: Number(button.dataset.dayIndex),
      slotIndex: Number(button.dataset.slotIndex),
    };
    const next = moveFocus(days, current, direction);
    const nextDay = days[next.dayIndex];
    const nextSlot = nextDay?.slots[next.slotIndex];
    if (!nextSlot || nextSlot.disabled) return;

    this.#moveRovingFocus(slotValue(nextDay.date, nextSlot.start));
  }

  /** @param {KeyboardEvent} event */
  #onStripKeyDown(event) {
    /** @type {Record<string,number|string>} */
    const map = { ArrowLeft: -1, ArrowRight: 1, Home: "home", End: "end" };
    const action = map[event.key];
    if (action === undefined) return;
    event.preventDefault();

    const days = this.#projectedDays();
    const currentIndex = Math.max(
      0,
      days.findIndex((day) => day.date === this.activeDate),
    );
    let nextIndex = currentIndex;
    if (action === "home") nextIndex = 0;
    else if (action === "end") nextIndex = days.length - 1;
    else if (typeof action === "number")
      nextIndex = Math.max(0, Math.min(days.length - 1, currentIndex + action));

    const next = days[nextIndex];
    if (!next || next.date === this.activeDate) {
      const same = this.querySelector(`.sp-strip-day[data-date="${CSS.escape(this.activeDate)}"]`);
      if (same instanceof HTMLButtonElement) same.focus();
      return;
    }
    this.#setPendingFocus(`.sp-strip-day[data-date="${CSS.escape(next.date)}"]`);
    this.#setActiveDate(next.date);
  }

  /**
   * @param {KeyboardEvent} event
   * @param {SlotDay[]} days
   * @param {string} direction
   */
  #onPanelKeyDown(event, days, direction) {
    if (!(event.target instanceof HTMLButtonElement)) return;
    const button = event.target;
    const activeIndex = Math.max(
      0,
      days.findIndex((day) => day.date === this.activeDate),
    );
    const active = days[activeIndex];
    if (!active) return;
    const enabled = active.slots
      .map((slot, slotIndex) => ({ slot, slotIndex }))
      .filter(({ slot }) => !slot.disabled);
    if (!enabled.length) return;

    const currentSlotIndex = Number(button.dataset.slotIndex);
    let position = enabled.findIndex(({ slotIndex }) => slotIndex === currentSlotIndex);
    if (position < 0) {
      const currentValue = button.getAttribute("data-value") || "";
      position = Math.max(
        0,
        enabled.findIndex(
          ({ slot }) =>
            slotValue(active.date, slot.start) === (this.#focusedValue || this.value || currentValue),
        ),
      );
    }
    let nextPosition = position;
    if (direction === "home") nextPosition = 0;
    else if (direction === "end") nextPosition = enabled.length - 1;
    else if (direction === "left" || direction === "up") nextPosition = Math.max(0, position - 1);
    else nextPosition = Math.min(enabled.length - 1, position + 1);

    const next = enabled[nextPosition];
    if (!next) return;
    this.#moveRovingFocus(slotValue(active.date, next.slot.start));
  }

  /** @param {HTMLButtonElement} button */
  #activateSlot(button) {
    if (button.disabled) return;
    const dayIndex = Number(button.dataset.dayIndex);
    const slotIndex = Number(button.dataset.slotIndex);
    const day = this.#projectedDays()[dayIndex];
    const slot = day?.slots[slotIndex];
    if (!day || !slot || slot.disabled) return;

    const value = slotValue(day.date, slot.start);
    this.#setPendingFocus(`.sp-slot[data-value="${CSS.escape(value)}"]`);
    // The consulted day follows the last explicitly targeted slot,
    // so switching projections keeps showing the selected day.
    this.#setActiveDate(day.date);
    this.value = value;
    this.#focusedValue = value;
    this.dispatchEvent(new CustomEvent("slotactivate", { detail: { value, day, slot }, bubbles: true }));
  }
}
