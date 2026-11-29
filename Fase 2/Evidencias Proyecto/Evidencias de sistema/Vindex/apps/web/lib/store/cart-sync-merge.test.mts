import assert from "node:assert/strict";
import test from "node:test";
import { mergeCartQuantities } from "./cart-sync-merge.ts";

test("keeps local cart authoritative for the same owner", () => {
  const quantities = mergeCartQuantities(
    [{ id: 2, quantity: 1 }],
    [
      { product_id: 2, quantity: 3 },
      { product_id: 7, quantity: 1 },
    ],
    true,
  );

  assert.deepEqual([...quantities], [[2, 1]]);
});

test("merges remote cart items when assigning a cart to an owner", () => {
  const quantities = mergeCartQuantities(
    [{ id: 2, quantity: 1 }],
    [
      { product_id: 2, quantity: 3 },
      { product_id: 7, quantity: 1 },
    ],
    false,
  );

  assert.deepEqual([...quantities], [
    [2, 4],
    [7, 1],
  ]);
});
