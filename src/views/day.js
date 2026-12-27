import { toUtcDate } from "../date.js";
import { slotValue } from "../model.js";
import {
  dateTimeFormat,
  dayEmpty,
  escapeAttr,
  escapeHtml,
  noticeBlock,
  noticeIndicator,
  rovingValue,
  slotButton,
  slotCountText,
} from "./shared.js";

const UTC_FORMAT = { timeZone: "UTC" };

/** @typedef {import("../model.js").SlotDay} SlotDay */
/** @typedef {import("./shared.js").SlotCountMessages & {empty:string,closed:string,days:string}} DayMessages */

/**
 * Day projection: a strip of days plus the slots of the consulted day.
 * The strip uses aria-pressed (consulted day), never aria-current="date".
 * Today stays independently discoverable via data-today.
 * A day in `unknown` (still loading, or failed to load) shows no count and no
 * empty message: it is not known to be empty.
 * @param {{visible:SlotDay[],activeDate:string,today:string,value:string,focusedValue:string,noticeDisplay:"inline"|"action"|"none",messages:DayMessages,locale:string,unknown?:ReadonlySet<string>}} options
 */
export function renderDay({
  visible,
  activeDate,
  today,
  value,
  focusedValue,
  noticeDisplay,
  messages,
  locale,
  unknown = new Set(),
}) {
  const formatterStripDay = dateTimeFormat(locale, { weekday: "short", ...UTC_FORMAT });
  const formatterStripDate = dateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...UTC_FORMAT,
  });
  const formatterPanelDay = dateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...UTC_FORMAT,
  });

  const activeIndex = Math.max(
    0,
    visible.findIndex((day) => day.date === activeDate),
  );
  const active = visible[activeIndex];

  const strip = visible
    .map(
      /** @param {SlotDay} day @param {number} dayIndex */ (day, dayIndex) => {
        const date = toUtcDate(day.date);
        const pressed = day.date === active.date;
        const isToday = day.date === today;
        const closed = Boolean(day.closed);
        const count = unknown.has(day.date)
          ? ""
          : closed
            ? messages.closed
            : slotCountText(day.slots.length, messages);
        const label = formatterPanelDay.format(date);
        return `<button type="button" class="sp-strip-day" data-date="${escapeAttr(day.date)}" data-day-index="${dayIndex}" aria-pressed="${pressed ? "true" : "false"}"${isToday ? " data-today" : ""}${closed ? " data-closed" : ""} tabindex="${pressed ? 0 : -1}">
        <span class="sp-strip-weekday">${escapeHtml(formatterStripDay.format(date))}</span>
        <strong class="sp-strip-date">${escapeHtml(formatterStripDate.format(date))}</strong>
        <span class="sp-strip-count" aria-hidden="true">${escapeHtml(count)}</span>
        <span class="sp-visually-hidden">${escapeHtml(count ? `${label}: ${count}` : label)}</span>
      </button>`;
      },
    )
    .join("");

  const enabled = active.slots
    .filter(/** @param {import("../model.js").Slot} slot */ (slot) => !slot.disabled)
    .map(/** @param {import("../model.js").Slot} slot */ (slot) => slotValue(active.date, slot.start));
  const firstEnabled = enabled[0] || "";
  const activeFocus = rovingValue(enabled, focusedValue, value, firstEnabled);

  // `inline` reveals the full notice here (non-interactive text); `action`
  // keeps the single control in the panel header; `none` renders nothing.
  const inline = noticeDisplay === "inline";
  const notice = active.notice && inline ? noticeBlock(active.notice) : "";
  const headerNotice =
    active.notice && noticeDisplay === "action"
      ? noticeIndicator({ interactive: true, dayIndex: activeIndex, ...active.notice })
      : "";
  const panelLabel = formatterPanelDay.format(toUtcDate(active.date));

  const activeClosed = Boolean(active.closed);

  let panelBody;
  if (active.slots.length === 0) {
    const message = activeClosed ? messages.closed : messages.empty;
    panelBody = `${notice}${dayEmpty(unknown.has(active.date) ? "" : message)}`;
  } else {
    const slots = active.slots
      .map(
        /** @param {import("../model.js").Slot} slot @param {number} slotIndex */ (slot, slotIndex) => {
          const slotVal = slotValue(active.date, slot.start);
          return slotButton({
            date: active.date,
            slot,
            dayIndex: activeIndex,
            slotIndex,
            // A disabled slot can never read as selected (U7), even
            // when `value` is assigned programmatically.
            selected: slotVal === value && !slot.disabled,
            tabbed: slotVal === activeFocus && !slot.disabled,
          });
        },
      )
      .join("");
    panelBody = `${notice}<div class="sp-panel-slots" role="listbox" aria-label="${escapeAttr(panelLabel)}">${slots}</div>`;
  }

  const html = `<div class="sp-daystrip" role="group" aria-label="${escapeAttr(messages.days)}">${strip}</div>
    <section class="sp-panel" data-date="${escapeAttr(active.date)}"${activeClosed ? " data-closed" : ""}>
      <header class="sp-panel-header">
        <strong class="sp-panel-title">${escapeHtml(panelLabel)}</strong>
        ${headerNotice}
      </header>
      ${panelBody}
    </section>`;

  return { html };
}
