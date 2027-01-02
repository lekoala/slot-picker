import { expect, test } from "bun:test";
import * as fc from "fast-check";
import { compareDates } from "../../src/date.js";
import {
  ensureVisible,
  normalizeDays,
  projectDates,
  resolveActiveDate,
  stepStart,
  visibleDays,
} from "../../src/model.js";
import { renderColumns } from "../../src/views/columns.js";

// Independent civil ordinal arithmetic (Howard Hinnant's algorithm). The
// oracle never calls the component's date helpers for arithmetic.
function daysFromCivil(year, month, day) {
  const adjustedYear = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(adjustedYear / 400);
  const yearOfEra = adjustedYear - era * 400;
  const monthPrime = (month + 9) % 12;
  const dayOfYear = Math.floor((153 * monthPrime + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra;
}

function civilFromDays(days) {
  const era = Math.floor(days / 146097);
  const dayOfEra = days - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) /
      365,
  );
  const year = yearOfEra + era * 400;
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthPrime = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthPrime + 2) / 5) + 1;
  const month = monthPrime + (monthPrime < 10 ? 3 : -9);
  return { year: year + (month <= 2 ? 1 : 0), month, day };
}

function formatCivil({ year, month, day }) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function ordinal(date) {
  const [year, month, day] = date.split("-").map(Number);
  return daysFromCivil(year, month, day);
}

function fromOrdinal(value) {
  return formatCivil(civilFromDays(value));
}

const baseOrdinal = ordinal("2024-01-01");
const baseWeekday = 1; // 2024-01-01 was a Monday.
function oracleWeekday(date) {
  return (((baseWeekday + ordinal(date) - baseOrdinal) % 7) + 7) % 7;
}

function stepDate(date, amount) {
  return fromOrdinal(ordinal(date) + amount);
}

function clampOracle(date, min, max) {
  if (min && compareDates(date, min) < 0) return min;
  if (max && compareDates(date, max) > 0) return max;
  return date;
}

function takeVisible(from, count, hidden, step, bound) {
  const dates = [];
  let date = from;
  for (let guard = 0; dates.length < count && guard < 600; guard++) {
    if (bound && (step > 0 ? compareDates(date, bound) > 0 : compareDates(date, bound) < 0)) break;
    if (!hidden.includes(oracleWeekday(date))) dates.push(date);
    date = stepDate(date, step);
  }
  return dates;
}

function oracleProject(start, count, hidden, min, max) {
  if (!count || count < 1 || (min && max && compareDates(min, max) > 0)) return [];
  const requested = Math.min(14, Math.trunc(count));
  const from = clampOracle(start, min, max);
  const first = takeVisible(from, 1, hidden, 1, max)[0];
  if (!first) return takeVisible(from, requested, hidden, -1, min).reverse();
  const forward = takeVisible(first, requested, hidden, 1, max);
  if (forward.length === requested) return forward;
  const backward = takeVisible(stepDate(first, -1), requested - forward.length, hidden, -1, min);
  return [...backward.reverse(), ...forward];
}

function oracleAllProjectable(hidden, min, max) {
  if (!min || !max || compareDates(min, max) > 0) return [];
  const result = [];
  for (let value = ordinal(min), end = ordinal(max); value <= end; value++) {
    const date = fromOrdinal(value);
    if (!hidden.includes(oracleWeekday(date))) result.push(date);
  }
  return result;
}

const date = fc.integer({ min: 0, max: 1200 }).map((offset) => fromOrdinal(baseOrdinal + offset));
const hiddenDays = fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 0, maxLength: 6 });
const bounds = fc.oneof(
  fc.constant(["", ""]),
  fc.tuple(date, date).map(([a, b]) => (compareDates(a, b) <= 0 ? [a, b] : [b, a])),
  fc.tuple(date, date).map(([a, b]) => (compareDates(a, b) > 0 ? [a, b] : [b, a])),
);

test("projectDates matches an independent bounded projection oracle", async () => {
  await fc.assert(
    fc.property(
      date,
      fc.integer({ min: 0, max: 18 }),
      hiddenDays,
      bounds,
      (start, count, hidden, [min, max]) => {
        const actual = projectDates(start, count, hidden, min, max);
        const expected = oracleProject(start, count, hidden, min, max);
        expect(actual).toEqual(expected);
        expect(new Set(actual).size).toBe(actual.length);
        for (let index = 1; index < actual.length; index++) {
          expect(compareDates(actual[index - 1], actual[index])).toBeLessThan(0);
        }
        for (const projected of actual) {
          expect(hidden).not.toContain(oracleWeekday(projected));
          if (min) expect(compareDates(projected, min)).toBeGreaterThanOrEqual(0);
          if (max) expect(compareDates(projected, max)).toBeLessThanOrEqual(0);
        }
      },
    ),
    { numRuns: 500 },
  );
});

test("adjacent navigation is bounded, progressive, boundary-reaching, and reversible for full steps", async () => {
  await fc.assert(
    fc.property(
      date,
      fc.integer({ min: 1, max: 8 }),
      hiddenDays,
      bounds,
      (start, count, hidden, [min, max]) => {
        const dates = projectDates(start, count, hidden, min, max);
        // Invalid ranges and intervals with no projectable day have no navigation
        // state to step from; their empty projection is covered by the oracle above.
        if (!dates.length) return;
        const all = oracleAllProjectable(hidden, min, max);
        for (const direction of [1, -1]) {
          const movedStart = stepStart(dates, direction, hidden, min, max);
          const moved = projectDates(movedStart, count, hidden, min, max);
          expect(moved).toHaveLength(dates.length);
          if (movedStart === dates[0]) {
            // A stationary arrow is only allowed when no projectable date remains
            // on that side; progression must never be blocked before the boundary.
            if (!all.length) continue;
            if (direction > 0)
              expect(all.some((day) => compareDates(day, dates[dates.length - 1]) > 0)).toBe(false);
            else expect(all.some((day) => compareDates(day, dates[0]) < 0)).toBe(false);
            continue;
          }
          /** @type {boolean} */
          let nonOverlapping;
          if (direction > 0) {
            expect(compareDates(moved[moved.length - 1], dates[dates.length - 1])).toBeGreaterThan(0);
            nonOverlapping = compareDates(moved[0], dates[dates.length - 1]) > 0;
          } else {
            expect(compareDates(moved[0], dates[0])).toBeLessThan(0);
            nonOverlapping = compareDates(moved[moved.length - 1], dates[0]) < 0;
          }
          // Full adjacent moves remain exact inverse operations. Only the
          // documented boundary-aligned overlapping step may break round-tripping.
          if (nonOverlapping) expect(stepStart(moved, -direction, hidden, min, max)).toBe(dates[0]);
        }
      },
    ),
    { numRuns: 500 },
  );
});

test("repeated arrows reach both bounded ends", async () => {
  await fc.assert(
    fc.property(
      date,
      fc.integer({ min: 1, max: 8 }),
      hiddenDays,
      fc.tuple(date, date).map(([a, b]) => (compareDates(a, b) <= 0 ? [a, b] : [b, a])),
      (start, count, hidden, [min, max]) => {
        const all = oracleAllProjectable(hidden, min, max);
        const initial = projectDates(start, count, hidden, min, max);
        if (!all.length || !initial.length) return;
        const reachable = new Set(initial);
        for (const direction of [1, -1]) {
          let current = initial;
          for (let guard = 0; guard < all.length + 2; guard++) {
            for (const day of current) reachable.add(day);
            const nextStart = stepStart(current, direction, hidden, min, max);
            if (nextStart === current[0]) break;
            current = projectDates(nextStart, count, hidden, min, max);
          }
          for (const day of current) reachable.add(day);
          expect(current).toContain(direction > 0 ? all[all.length - 1] : all[0]);
        }
        expect(all.filter((day) => !reachable.has(day))).toEqual([]);
      },
    ),
    { numRuns: 500 },
  );
});

test("bounded arrows align overlapping windows at the boundaries", () => {
  const dates = projectDates("2026-09-02", 2, [], "2026-09-01", "2026-09-04");
  expect(dates).toEqual(["2026-09-02", "2026-09-03"]);
  expect(stepStart(dates, 1, [], "2026-09-01", "2026-09-04")).toBe("2026-09-03");
  expect(stepStart(dates, -1, [], "2026-09-01", "2026-09-04")).toBe("2026-09-01");

  const upper = projectDates("2026-06-01", 7, [], "2026-06-01", "2026-06-10");
  expect(stepStart(upper, 1, [], "2026-06-01", "2026-06-10")).toBe("2026-06-04");
  const lower = projectDates("2026-06-04", 7, [], "2026-06-01", "2026-06-10");
  expect(stepStart(lower, -1, [], "2026-06-01", "2026-06-10")).toBe("2026-06-01");
});

test("ensureVisible keeps the consulted projectable day in the final window", async () => {
  await fc.assert(
    fc.property(
      date,
      fc.integer({ min: 1, max: 8 }),
      date,
      hiddenDays,
      bounds,
      (start, count, target, hidden, [min, max]) => {
        if (min && max && compareDates(min, max) > 0) return;
        const clamped = clampOracle(target, min, max);
        const nextStart = ensureVisible(start, count, clamped, min, max, hidden);
        const dates = projectDates(nextStart, count, hidden, min, max);
        if (!dates.length) return;
        const forward = takeVisible(clamped, 1, hidden, 1, max)[0];
        const desired = forward ?? takeVisible(clamped, 1, hidden, -1, min)[0];
        if (desired) expect(dates).toContain(desired);
        expect(dates).toContain(resolveActiveDate(dates, clamped));
      },
    ),
    { numRuns: 500 },
  );
});

test("ensureVisible consults the last projectable day before a hidden max", () => {
  // 2026-09-22 is a Tuesday. With Tuesdays hidden and max on that date there is
  // no next projected column; consulting max must align on Monday 09-21.
  expect(ensureVisible("2026-09-01", 1, "2026-09-22", "2026-09-01", "2026-09-22", [2])).toBe("2026-09-21");
});

const time = fc.integer({ min: 0, max: 23 * 60 + 59 }).map((minutes) => {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
});
const slotList = fc
  .uniqueArray(time, { minLength: 0, maxLength: 4 })
  .map((starts) => starts.map((start) => ({ start })));

test("columns render exactly the source slots for each projected day", async () => {
  const messages = {
    oneSlot: "1 slot",
    manySlots: "{n} slots",
    empty: "No availability",
    closed: "Closed",
  };
  await fc.assert(
    fc.property(
      date,
      fc.integer({ min: 1, max: 5 }),
      fc.array(slotList, { minLength: 8, maxLength: 8 }),
      (start, count, lists) => {
        const dates = projectDates(start, count);
        const input = dates.map((day, index) => ({ date: day, slots: lists[index] }));
        // Extra source data outside the projection must not leak into it.
        input.push({ date: stepDate(dates[dates.length - 1], 1), slots: lists[5] });
        input.reverse();
        const normalized = normalizeDays(input);
        const visible = visibleDays(normalized, dates);
        expect(visible.map((day) => day.date)).toEqual(dates);
        for (const day of visible) {
          const source = normalized.find((candidate) => candidate.date === day.date);
          expect(day.slots.map((slot) => slot.start)).toEqual(
            source ? source.slots.map((slot) => slot.start) : [],
          );
        }
        const { html } = renderColumns({
          visible,
          value: "",
          focusedValue: "",
          maxVisibleRows: 8,
          expanded: false,
          noticeDisplay: "action",
          messages,
          locale: "en",
        });
        const rendered = [...html.matchAll(/data-value="([^"]+)"/g)].map((match) => match[1]);
        const expected = visible.flatMap((day) => day.slots.map((slot) => `${day.date}T${slot.start}`));
        expect(rendered).toEqual(expected);
        expect(new Set(rendered).size).toBe(rendered.length);
      },
    ),
    { numRuns: 300 },
  );
});
