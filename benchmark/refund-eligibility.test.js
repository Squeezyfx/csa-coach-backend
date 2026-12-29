import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRefundEligibility, formatMoney } from "../refund-eligibility.js";

const NOW = Date.parse("2026-12-29T15:00:00Z");
const paidAt = Math.floor((NOW - 2 * 24 * 3600 * 1000) / 1000);

function base(overrides = {}) {
  return {
    userId: "user-1",
    planCode: "pro",
    nowMs: NOW,
    profile: { id: "user-1", stripe_subscription_id: "sub_1", stripe_customer_id: "cus_1" },
    subscription: { id: "sub_1", status: "active", customer: "cus_1", metadata: { supabase_user_id: "user-1", plan_code: "pro" } },
    invoices: [{ id: "in_1", status: "paid", amount_paid: 2900, currency: "usd", charge: "ch_1", payment_intent: "pi_1", status_transitions: { paid_at: paidAt } }],
    refunds: [],
    ...overrides,
  };
}

test("eligible within 7 days of first payment", () => {
  const result = evaluateRefundEligibility(base());
  assert.equal(result.eligible, true);
  assert.equal(result.action, "refund_and_cancel");
  assert.equal(result.amount, 2900);
  assert.equal(result.chargeId, "ch_1");
});

test("exactly at deadline is eligible, after deadline is not", () => {
  const deadline = paidAt * 1000 + 7 * 24 * 3600 * 1000;
  assert.equal(evaluateRefundEligibility(base({ nowMs: deadline })).eligible, true);
  const late = evaluateRefundEligibility(base({ nowMs: deadline + 1 }));
  assert.equal(late.eligible, false);
  assert.equal(late.reason, "window_expired");
});

test("second paid invoice blocks refund", () => {
  const result = evaluateRefundEligibility(base({
    invoices: [...base().invoices, { id: "in_2", status: "paid", amount_paid: 2900, currency: "usd", charge: "ch_2", status_transitions: { paid_at: paidAt } }],
  }));
  assert.equal(result.reason, "not_first_payment");
});

test("subscription belonging to another user is refused", () => {
  const input = base();
  input.subscription.metadata.supabase_user_id = "user-2";
  assert.equal(evaluateRefundEligibility(input).reason, "subscription_mismatch");
});

test("trialing, starter and cancelled are refused", () => {
  const trialing = base(); trialing.subscription.status = "trialing";
  assert.equal(evaluateRefundEligibility(trialing).reason, "trialing_no_payment");
  assert.equal(evaluateRefundEligibility(base({ planCode: "starter" })).reason, "not_paid_plan");
  const cancelled = base(); cancelled.subscription.status = "canceled";
  assert.equal(evaluateRefundEligibility(cancelled).reason, "subscription_not_active");
});

test("full prior refund allows cancel-only completion, partial blocks", () => {
  const full = evaluateRefundEligibility(base({ refunds: [{ id: "re_1", status: "succeeded", amount: 2900, charge: "ch_1" }] }));
  assert.equal(full.eligible, true);
  assert.equal(full.action, "cancel_only_already_refunded");
  const partial = evaluateRefundEligibility(base({ refunds: [{ id: "re_1", status: "succeeded", amount: 1000, charge: "ch_1" }] }));
  assert.equal(partial.reason, "partial_refund_exists");
  const failed = evaluateRefundEligibility(base({ refunds: [{ id: "re_1", status: "failed", amount: 2900, charge: "ch_1" }] }));
  assert.equal(failed.action, "refund_and_cancel");
});

test("newer Stripe invoice payments shape is read", () => {
  const input = base({
    invoices: [{ id: "in_1", status: "paid", amount_paid: 5900, currency: "usd", created: paidAt, payments: { data: [{ payment: { charge: "ch_new", payment_intent: "pi_new" } }] } }],
    planCode: "elite",
  });
  const result = evaluateRefundEligibility(input);
  assert.equal(result.eligible, true);
  assert.equal(result.chargeId, "ch_new");
  assert.equal(formatMoney(5900, "usd"), "US$59.00");
});
