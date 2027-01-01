import { describe, expect, test } from "bun:test";
import { SlotSourceController } from "../../src/source.js";

describe("slot source controller", () => {
  test("returns null without a source", async () => {
    const controller = new SlotSourceController();
    expect(await controller.load({ start: "2026-11-17", end: "2026-11-21", dayCount: 5 })).toBeNull();
    expect(await controller.next({ after: "2026-11-21" })).toBeNull();
  });

  test("a superseded next() honoring the signal resolves to null", async () => {
    const controller = new SlotSourceController();
    let firstSignal;
    controller.source = {
      load: () => [],
      next: ({ signal }) => {
        firstSignal = signal;
        return new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        });
      },
    };

    const first = controller.next({ after: "2026-11-21" });
    expect(firstSignal.aborted).toBe(false);
    controller.source = { load: () => [], next: () => "2026-12-10" };
    // Replacing the source aborts the in-flight `next()`: the stale call
    // resolves to null instead of rejecting with AbortError.
    await expect(first).resolves.toBeNull();
    await expect(controller.next({ after: "2026-11-21" })).resolves.toBe("2026-12-10");
  });

  test("a superseding next() call aborts the previous one into null", async () => {
    const controller = new SlotSourceController();
    controller.source = {
      load: () => [],
      next: ({ signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    };

    const first = controller.next({ after: "2026-11-21" });
    // A second call supersedes the first without replacing the source.
    const second = controller.next({ after: "2026-11-21" });
    await expect(first).resolves.toBeNull();
    // The second call is still pending: abort it to settle the test.
    controller.abort();
    await expect(second).resolves.toBeNull();
  });

  test("a superseded load rejection resolves to null while the current failure rejects", async () => {
    const controller = new SlotSourceController();
    const rejecters = [];
    controller.source = () => new Promise((_, reject) => rejecters.push(reject));

    const first = controller.load({ start: "2026-11-17", end: "2026-11-18", dayCount: 2 });
    const second = controller.load({ start: "2026-11-19", end: "2026-11-20", dayCount: 2 });
    const firstResult = expect(first).resolves.toBeNull();
    const secondResult = expect(second).rejects.toThrow("current failure");
    rejecters[0](new Error("stale failure"));
    rejecters[1](new Error("current failure"));
    await firstResult;
    await secondResult;
  });

  test("an aborted load honoring its signal resolves to null", async () => {
    const controller = new SlotSourceController();
    controller.source = ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });

    const result = expect(
      controller.load({ start: "2026-11-17", end: "2026-11-18", dayCount: 2 }),
    ).resolves.toBeNull();
    controller.abort();
    await result;
  });

  test("a superseded ordinary next() rejection resolves to null", async () => {
    const controller = new SlotSourceController();
    const rejecters = [];
    controller.source = {
      load: () => [],
      next: () => new Promise((_, reject) => rejecters.push(reject)),
    };

    const first = controller.next({ after: "2026-11-21" });
    const second = controller.next({ after: "2026-11-21" });
    const firstResult = expect(first).resolves.toBeNull();
    rejecters[0](new Error("stale next failure"));
    await firstResult;
    controller.abort();
    rejecters[1](new Error("aborted next failure"));
    await expect(second).resolves.toBeNull();
  });
});
