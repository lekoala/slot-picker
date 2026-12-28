import { join } from "node:path";
import { expect, test } from "@playwright/test";

const DATE_PICKER_CDN =
  "https://cdn.jsdelivr.net/npm/@lekoala/date-picker@0.6.4/dist/date-picker.standalone.min.js";
const DATE_PICKER_LOCAL = join(
  process.cwd(),
  "node_modules/@lekoala/date-picker/dist/date-picker.standalone.min.js",
);

// Keep the CDN integration test deterministic; the artifact remains the exact pinned release.
test.beforeEach(async ({ page }) => {
  await page.route(DATE_PICKER_CDN, (route) =>
    route.fulfill({
      path: DATE_PICKER_LOCAL,
      contentType: "text/javascript",
      headers: { "access-control-allow-origin": "*" },
    }),
  );
});

test("booking demo selects a simulated slot and navigates weeks", async ({ page }) => {
  await page.goto("/demo/booking.html");

  const picker = page.locator("#booking-picker");
  await expect(page.locator("#range-heading")).toHaveText(/Week of November 23–28/);
  await expect(picker.locator(".sp-strip-day")).toHaveCount(6);
  await expect(picker.locator('.sp-strip-day[data-date="2026-11-24"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await picker.locator('.sp-strip-day[data-date="2026-11-23"]').click();
  await expect(picker.locator('.sp-panel-slots .sp-slot[data-value="2026-11-23T17:15"]')).toHaveCount(0);

  await picker.locator('.sp-strip-day[data-date="2026-11-24"]').click();
  await picker.locator('.sp-panel-slots .sp-slot[data-value="2026-11-24T08:30"]').click();
  await expect(picker).toHaveAttribute("value", "2026-11-24T08:30");
  await expect(page.locator("#selection-output")).toContainText("Tuesday, November 24 at 08:30");
  await expect(page.locator("#confirm-button")).toBeEnabled();

  await page.locator("#confirm-button").click();
  await expect(page.locator("#confirmation")).toHaveAttribute("role", "status");
  await expect(page.locator("#confirmation")).toContainText(
    "Slot confirmed for Tuesday, November 24 at 08:30.",
  );

  await picker.locator(".sp-nav-next").click();
  await expect(page.locator("#range-heading")).toHaveText(/Week of November 30.+December 5/);
  await expect(picker).toHaveAttribute("value", "2026-11-24T08:30");
});

test("booking demo jumps to a distant week through the date picker", async ({ page }) => {
  await page.goto("/demo/booking.html");

  await expect(page.locator("#jump-picker .dp-picker-button")).toBeVisible();
  const input = page.locator("#jump-date");
  await expect(input).toHaveValue("24/11/2026");

  await input.click();
  await input.press("Control+A");
  await input.pressSequentially("18052027");
  await input.press("Tab");

  await expect(input).toHaveValue("18/05/2027");
  await expect(page.locator("#jump-picker")).toHaveAttribute("value", "2027-05-18");
  await expect(page.locator("#range-heading")).toHaveText(/Week of May 17–22/);
  await expect(page.locator("#booking-picker")).toHaveAttribute("active-date", "2027-05-18");
  await expect(page.locator('#booking-picker .sp-strip-day[data-date="2027-05-17"]')).toBeVisible();
  await expect(page.locator('#booking-picker .sp-strip-day[data-date="2027-05-22"]')).toBeVisible();
});

test("booking demo explains a disabled typed jump date", async ({ page }) => {
  await page.goto("/demo/booking.html");

  const input = page.locator("#jump-date");
  await input.click();
  await input.press("Control+A");
  await input.pressSequentially("29112026");
  await input.press("Tab");

  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#jump-error")).toBeVisible();
  await expect(page.locator("#jump-error")).toHaveText("This date is unavailable");
  await expect(page.locator("#jump-picker")).toHaveAttribute("value", "2026-11-24");
  await expect(page.locator("#booking-picker")).toHaveAttribute("active-date", "2026-11-24");

  await input.click();
  await input.press("Control+A");
  await input.pressSequentially("30112026");
  await input.press("Tab");

  await expect(page.locator("#jump-error")).toBeHidden();
  await expect(page.locator("#jump-picker")).toHaveAttribute("value", "2026-11-30");
  await expect(page.locator("#booking-picker")).toHaveAttribute("active-date", "2026-11-30");
});

test("booking demo keeps the home shortcut clickable in its custom navigation row", async ({ page }) => {
  await page.goto("/demo/booking.html");

  const picker = page.locator("#booking-picker");
  await picker.locator(".sp-nav-next").click();
  const home = picker.locator(".sp-home");
  await expect(home).toBeVisible();

  const hitIsHome = await page.evaluate(() => {
    const button = document.querySelector("#booking-picker .sp-home");
    const box = button.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return hit === button || Boolean(hit?.closest(".sp-home"));
  });
  expect(hitIsHome).toBe(true);

  await home.click();
  await expect(page.locator("#range-heading")).toHaveText(/Week of November 23–28/);
});

test("booking demo reserves wrapped range heading space on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/demo/booking.html");

  const picker = page.locator("#booking-picker");
  await expect(picker.locator(".sp-strip-day")).toHaveCount(3);
  await expect(page.locator("#range-heading")).toHaveText(/Slots from November 23 to November 25/);
  await expect(picker.locator(".sp-panel-slots .sp-slot").first()).toBeVisible();

  const headingBox = await page.locator("#range-heading").boundingBox();
  const firstDayBox = await picker.locator(".sp-strip-day").first().boundingBox();
  expect(headingBox).not.toBeNull();
  expect(firstDayBox).not.toBeNull();
  expect(headingBox.y + headingBox.height).toBeLessThanOrEqual(firstDayBox.y + 1);

  await picker.locator(".sp-nav-next").click();
  const homeBox = await picker.locator(".sp-home").boundingBox();
  const awayHeadingBox = await page.locator("#range-heading").boundingBox();
  expect(homeBox).not.toBeNull();
  expect(awayHeadingBox).not.toBeNull();
  expect(homeBox.y + homeBox.height).toBeLessThanOrEqual(awayHeadingBox.y + 1);
});
