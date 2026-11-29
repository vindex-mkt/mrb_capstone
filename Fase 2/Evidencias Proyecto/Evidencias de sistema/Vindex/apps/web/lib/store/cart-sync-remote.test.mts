import assert from "node:assert/strict";
import test from "node:test";
import { enqueueCartSync } from "./cart-sync-remote.ts";

test("serializes remote writes for the same cart", async () => {
  const events: string[] = [];
  let releaseFirst: () => void = () => {};
  const first = enqueueCartSync(
    "cart-serialization-test",
    () => new Promise<void>((resolve) => {
      events.push("first-started");
      releaseFirst = () => {
        events.push("first-finished");
        resolve();
      };
    }),
  );
  const second = enqueueCartSync("cart-serialization-test", async () => {
    events.push("second-finished");
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["first-started"]);

  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(events, ["first-started", "first-finished", "second-finished"]);
});
