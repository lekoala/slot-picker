import { expect, test } from "@playwright/test";

test("booking demo selects a simulated slot and navigates weeks", async ({ page }) => {
  await page.goto("/demo/booking.html");

  const picker = page.locator("#booking-picker");
  await expect(page.locator("#range-heading")).toHaveText(/Semaine du 23 au 28 novembre/);
  await expect(picker.locator(".sp-strip-day")).toHaveCount(6);
  await expect(picker.locator('.sp-strip-day[data-date="2026-11-24"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await picker.locator('.sp-panel-slots .sp-slot[data-value="2026-11-24T08:30"]').click();
  await expect(picker).toHaveAttribute("value", "2026-11-24T08:30");
  await expect(page.locator("#selection-output")).toContainText("Mardi 24 novembre à 08:30");
  await expect(page.locator("#confirm-button")).toBeEnabled();

  await picker.locator(".sp-nav-next").click();
  await expect(page.locator("#range-heading")).toHaveText(/Semaine du 30 novembre au 5 décembre/);
  await expect(picker).toHaveAttribute("value", "2026-11-24T08:30");
});
