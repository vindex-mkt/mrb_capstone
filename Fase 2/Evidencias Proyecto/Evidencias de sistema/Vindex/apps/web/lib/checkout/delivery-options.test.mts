import assert from "node:assert/strict";
import test from "node:test";
import { getAvailableDeliveryMethods } from "./delivery-options.ts";

test("returns only delivery methods selected for a product", () => {
  assert.deepEqual(
    getAvailableDeliveryMethods([
      { seller_id: "seller-a", shipping_available: true, pickup_available: true },
    ]),
    ["standard", "pickup"],
  );
  assert.deepEqual(
    getAvailableDeliveryMethods([
      { seller_id: "seller-a", shipping_available: true, pickup_available: false },
    ]),
    ["standard"],
  );
  assert.deepEqual(
    getAvailableDeliveryMethods([
      { seller_id: "seller-a", shipping_available: false, pickup_available: true },
    ]),
    ["pickup"],
  );
});

test("returns only methods available to every product in the cart", () => {
  assert.deepEqual(
    getAvailableDeliveryMethods([
      { seller_id: "seller-a", shipping_available: true, pickup_available: true },
      { seller_id: "seller-a", shipping_available: true, pickup_available: false },
    ]),
    ["standard"],
  );
  assert.deepEqual(
    getAvailableDeliveryMethods([
      { seller_id: "seller-a", shipping_available: true, pickup_available: false },
      { seller_id: "seller-b", shipping_available: false, pickup_available: true },
    ]),
    [],
  );
});

test("does not offer coordinated delivery for products from different sellers", () => {
  assert.deepEqual(
    getAvailableDeliveryMethods([
      { seller_id: "seller-a", pickup_available: true },
      { seller_id: "seller-b", pickup_available: true },
    ]),
    ["standard"],
  );
});

test("supports legacy cart entries without delivery fields", () => {
  assert.deepEqual(
    getAvailableDeliveryMethods([{ seller_id: "seller-a" }]),
    ["standard", "pickup"],
  );
  assert.deepEqual(getAvailableDeliveryMethods([]), []);
});
