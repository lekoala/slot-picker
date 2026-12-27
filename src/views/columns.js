import { toUtcDate } from "../date.js";
import { collapsedDays, slotValue } from "../model.js";
import {
  dateTimeFormat,
  dayEmpty,
  dayEmptyCompact,
  enabledValues,
  escapeAttr,
  escapeHtml,
  noticeBlock,
  noticeIndicator,
  rovingValue,
  slotButton,
} from "./shared.js";

const UTC_FORMAT = { timeZone: "UTC" };

/** @typedef {import("../model.js").SlotDay} SlotDay */
/** @typedef {import("./shared.js").SlotCountMessages & {empty:string,closed:string}} ColumnsMessages */

/**
 * Columns projection: N civil days side by side with their slots.
 * Empty days render a real DOM empty state (messages.empty); alignment
 * placeholders are aria-hidden and only used when the day has slots
 * but fewer rows than the visible grid. A day in `unknown` (still loading, or
 * failed to load) says nothing: it is not known to be empty.
 * @param {{visible:SlotDay[],value:string,focusedValue:string,maxVisibleRows:number,expanded:boolean,noticeDisplay:"inline"|"action"|"none",messages:ColumnsMessages,locale:string,unknown?:ReadonlySet<string>}} options
 */
export function renderColumns({
  visible,
  value,
  focusedValue,
  maxVisibleRows,
  expanded,
  noticeDisplay,
  messages,
  locale,
  unknown = new Set(),
}) {
  const formatterDay = dateTimeFormat(locale, { weekday: "short", ...UTC_FORMAT });
  const formatterDate = dateTimeFormat(locale, { day: "numeric", month: "short", ...UTC_FORMAT });
  // Collapse before computing roving focus: the single tabbable value must be
  // one of the rendered buttons, never a slot hidden by the visible row limit.
  const { days: collapsed, rows, hasOverflow } = collapsedDays(visible, maxVisibleRows, expanded);

  const enabled = enabledValues(collapsed);
  const firstEnabled = enabled[0] || "";
  const activeFocus = rovingValue(enabled, focusedValue, value, firstEnabled);

  const html = collapsed
    .map(
      /** @param {SlotDay} day @param {number} dayIndex */ (day, dayIndex) => {
        const date = toUtcDate(day.date);
        const weekday = formatterDay.format(date);
        const displayDate = formatterDate.format(date);
        const inline = noticeDisplay === "inline";
        const action = noticeDisplay === "action";
        // The dot is the only control (when the notice is projected at all).
        // `inline` additionally renders the readable block, which never
        // activates anything.
        const headerNotice =
          day.notice && (inline || action)
            ? noticeIndicator({ interactive: true, dayIndex, ...day.notice })
            : "";
        const noticeContent = day.notice && inline ? noticeBlock(day.notice) : "";
        const closed = Boolean(day.closed);

        let body;
        if (day.slots.length === 0) {
          // "Closed" is a day state, distinct from "open but no availability".
          const state = unknown.has(day.date)
            ? dayEmpty("")
            : closed
              ? dayEmpty(messages.closed)
              : dayEmptyCompact(messages.empty);
          body = `${noticeContent}${state}`;
        } else {
          const slots = day.slots;
          const slotMarkup = slots
            .map(
              /** @param {import("../model.js").Slot} slot @param {number} slotIndex */ (slot, slotIndex) => {
                const slotVal = slotValue(day.date, slot.start);
                return slotButton({
                  date: day.date,
                  slot,
                  dayIndex,
                  slotIndex,
                  // A disabled slot can never read as selected (U7), even
                  // when `value` is assigned programmatically.
                  selected: slotVal === value && !slot.disabled,
                  tabbed: slotVal === activeFocus && !slot.disabled,
                });
              },
            )
            .join("");
          const empties = Array.from(
            { length: Math.max(0, rows - slots.length) },
            () => '<span class="sp-empty" aria-hidden="true">–</span>',
          ).join("");
          body = `${noticeContent}<div class="sp-slots" role="listbox" aria-label="${escapeAttr(`${weekday} ${displayDate}`)}">${slotMarkup}${empties}</div>`;
        }

        return `<section class="sp-day" data-date="${escapeAttr(day.date)}"${closed ? " data-closed" : ""}>
        <header class="sp-day-header">
          <span class="sp-weekday">${escapeHtml(weekday)}</span>
          <strong class="sp-date">${escapeHtml(displayDate)}</strong>
          ${headerNotice}
        </header>
        ${body}
      </section>`;
      },
    )
    .join("");

  return {
    html: `<div class="sp-grid" role="presentation">${html}</div>`,
    hasOverflow,
  };
}
