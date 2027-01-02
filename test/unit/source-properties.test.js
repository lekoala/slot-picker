import { expect, test } from "bun:test";
import * as fc from "fast-check";
import { SlotSourceController } from "../../src/source.js";

function deferred() {
  /** @type {(value:unknown)=>void} */
  let resolve;
  /** @type {(reason?:unknown)=>void} */
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks() {
  for (let index = 0; index < 10; index++) await Promise.resolve();
}

const action = fc.oneof(
  fc.constant({ type: "load" }),
  fc.constant({ type: "next" }),
  fc.constant({ type: "abort" }),
  fc.constant({ type: "replace" }),
  fc.record({ type: fc.constant("settle"), index: fc.integer({ min: 0, max: 11 }), reject: fc.boolean() }),
);

test("the last requested remote operation wins under out-of-order settlement", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(action, { minLength: 2, maxLength: 12 }),
      fc.boolean(),
      async (actions, honorSignal) => {
        const controller = new SlotSourceController();
        const requests = [];
        const operations = [];
        let serial = 0;

        const makeSource = () => ({
          load: ({ signal }) => {
            const request = makeRequest("load", signal);
            return request.deferred.promise;
          },
          next: ({ signal }) => {
            const request = makeRequest("next", signal);
            return request.deferred.promise;
          },
        });

        function makeRequest(kind, signal) {
          const request = {
            id: serial++,
            kind,
            deferred: deferred(),
            settled: false,
            invalidated: false,
            settlement: null,
          };
          if (honorSignal) {
            signal.addEventListener("abort", () => {
              if (request.settled) return;
              request.settled = true;
              request.settlement = { reject: true, abort: true };
              request.deferred.reject(new DOMException("Aborted", "AbortError"));
            });
          }
          requests.push(request);
          return request;
        }

        function invalidate(filter) {
          for (const request of requests) {
            if (!request.settled && filter(request)) request.invalidated = true;
          }
        }

        function track(kind, promise) {
          const request = requests[requests.length - 1];
          const operation = { kind, request, outcome: null };
          promise.then(
            (value) => {
              operation.outcome = { status: "resolved", value };
            },
            (error) => {
              operation.outcome = {
                status: "rejected",
                message: error instanceof Error ? error.message : String(error),
              };
            },
          );
          operations.push(operation);
        }

        function settle(request, reject) {
          request.settled = true;
          const payload =
            request.kind === "next"
              ? `2026-12-${String((request.id % 28) + 1).padStart(2, "0")}`
              : [{ date: "2026-11-17", slots: [], id: request.id }];
          request.settlement = { reject, payload };
          if (reject) request.deferred.reject(new Error(`failure-${request.id}`));
          else request.deferred.resolve(payload);
        }

        controller.source = makeSource();
        for (const step of actions) {
          if (step.type === "load") {
            invalidate(() => true);
            const before = requests.length;
            track("load", controller.load({ start: "2026-11-17", end: "2026-11-21", dayCount: 5 }));
            expect(requests.length).toBe(before + 1);
          } else if (step.type === "next") {
            invalidate((request) => request.kind === "next");
            const before = requests.length;
            track("next", controller.next({ after: "2026-11-21" }));
            expect(requests.length).toBe(before + 1);
          } else if (step.type === "abort") {
            invalidate(() => true);
            controller.abort();
          } else if (step.type === "replace") {
            invalidate(() => true);
            controller.source = makeSource();
          } else {
            const open = requests.filter((request) => !request.settled);
            if (!open.length) continue;
            settle(open[step.index % open.length], step.reject);
            await flushMicrotasks();
          }
        }

        for (const request of requests) {
          if (!request.settled) settle(request, request.id % 2 === 1);
        }
        await flushMicrotasks();

        for (const operation of operations) {
          const { request } = operation;
          expect(operation.outcome, `${operation.kind} request ${request.id} settled`).not.toBeNull();
          if (request.invalidated) {
            expect(operation.outcome).toEqual({ status: "resolved", value: null });
            continue;
          }
          if (request.settlement?.reject) {
            expect(operation.outcome?.status).toBe("rejected");
            expect(operation.outcome?.message).toBe(`failure-${request.id}`);
          } else {
            expect(operation.outcome).toEqual({ status: "resolved", value: request.settlement?.payload });
          }
        }
      },
    ),
    { numRuns: 200 },
  );
});
