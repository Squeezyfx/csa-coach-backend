// Pure eligibility logic for the 7-day first-payment refund promise.
// Kept separate from server.js so it can be unit-tested without Stripe/Supabase.

export const REFUND_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const idOf = (value) => (typeof value === "string" ? value : value?.id || "");

export function invoicePaidAtSeconds(invoice) {
  const paidAt = Number(invoice?.status_transitions?.paid_at);
  if (Number.isFinite(paidAt) && paidAt > 0) return paidAt;
  const created = Number(invoice?.created);
  return Number.isFinite(created) && created > 0 ? created : null;
}

export function invoiceChargeId(invoice) {
  if (idOf(invoice?.charge)) return idOf(invoice.charge);
  const payments = invoice?.payments?.data || [];
  for (const entry of payments) {
    const payment = entry?.payment || entry;
    if (idOf(payment?.charge)) return idOf(payment.charge);
  }
  return "";
}

export function invoicePaymentIntentId(invoice) {
  if (idOf(invoice?.payment_intent)) return idOf(invoice.payment_intent);
  const payments = invoice?.payments?.data || [];
  for (const entry of payments) {
    const payment = entry?.payment || entry;
    if (idOf(payment?.payment_intent)) return idOf(payment.payment_intent);
  }
  return "";
}

function fail(reason, message, extra = {}) {
  return { eligible: false, reason, message, ...extra };
}

/**
 * @param {object} input
 * @param {object|null} input.profile Supabase profile row
 * @param {object|null} input.subscription Stripe subscription
 * @param {Array} input.invoices Stripe invoices for this subscription
 * @param {Array} input.refunds Stripe refunds (any; filtered here by charge/intent)
 * @param {string} input.userId authenticated Supabase user id
 * @param {string} input.planCode resolved plan: pro | elite | starter
 * @param {number} input.nowMs current time in ms
 */
export function evaluateRefundEligibility({
  profile = null,
  subscription = null,
  invoices = [],
  refunds = [],
  userId = "",
  planCode = "",
  nowMs = Date.now(),
} = {}) {
  if (!profile || !userId || profile.id !== userId) {
    return fail("profile_not_found", "Your CSA Coach profile could not be found.");
  }
  if (!subscription?.id || !profile.stripe_subscription_id) {
    return fail("no_subscription", "You do not have a paid subscription to refund.");
  }
  const metadataUserId =
    subscription.metadata?.supabase_user_id || subscription.metadata?.user_id || "";
  const belongsToUser =
    profile.stripe_subscription_id === subscription.id &&
    (!metadataUserId || metadataUserId === userId) &&
    (!profile.stripe_customer_id ||
      !idOf(subscription.customer) ||
      profile.stripe_customer_id === idOf(subscription.customer));
  if (!belongsToUser) {
    return fail("subscription_mismatch", "This subscription does not belong to your account. Please contact support.");
  }
  if (!["pro", "elite"].includes(String(planCode).toLowerCase())) {
    return fail("not_paid_plan", "Refunds are available on Pro and Elite first payments only.");
  }
  if (subscription.status === "trialing") {
    return fail("trialing_no_payment", "You are still in a trial and have not been charged yet, so there is no payment to refund. You can cancel before the trial ends.");
  }
  if (subscription.status !== "active") {
    return fail("subscription_not_active", "Your subscription is not active, so a self-serve refund is not available. Please contact support if you were charged in error.");
  }

  const paidInvoices = (invoices || [])
    .filter((invoice) => invoice && invoice.status === "paid" && Number(invoice.amount_paid) > 0)
    .sort((a, b) => (invoicePaidAtSeconds(a) || 0) - (invoicePaidAtSeconds(b) || 0));

  if (!paidInvoices.length) {
    return fail("no_first_payment", "No successful first payment was found for this subscription yet.");
  }
  if (paidInvoices.length > 1) {
    return fail("not_first_payment", "The 7-day refund applies to your first payment only, and this subscription has had more than one payment.");
  }

  const firstInvoice = paidInvoices[0];
  const paidAtSeconds = invoicePaidAtSeconds(firstInvoice);
  if (!paidAtSeconds) {
    return fail("payment_date_unknown", "We could not confirm when your first payment was made. Please contact support.");
  }
  const paidAtMs = paidAtSeconds * 1000;
  const deadlineMs = paidAtMs + REFUND_WINDOW_DAYS * DAY_MS;
  const chargeId = invoiceChargeId(firstInvoice);
  const paymentIntentId = invoicePaymentIntentId(firstInvoice);
  const amount = Number(firstInvoice.amount_paid);
  const currency = String(firstInvoice.currency || "usd").toLowerCase();
  const base = {
    planCode: String(planCode).toLowerCase(),
    subscriptionId: subscription.id,
    invoiceId: firstInvoice.id || "",
    chargeId,
    paymentIntentId,
    amount,
    currency,
    paidAt: new Date(paidAtMs).toISOString(),
    refundDeadline: new Date(deadlineMs).toISOString(),
  };

  const matchingRefunds = (refunds || []).filter((refund) => {
    if (!refund || ["failed", "canceled", "cancelled"].includes(String(refund.status || "").toLowerCase())) return false;
    return (
      (chargeId && idOf(refund.charge) === chargeId) ||
      (paymentIntentId && idOf(refund.payment_intent) === paymentIntentId)
    );
  });
  const refundedTotal = matchingRefunds.reduce((sum, refund) => sum + (Number(refund.amount) || 0), 0);
  if (refundedTotal >= amount && amount > 0) {
    // Refund already issued but subscription still active (e.g. cancel step
    // failed after refunding): allow completing the cancellation only.
    return {
      eligible: true,
      action: "cancel_only_already_refunded",
      reason: "already_refunded",
      message: "Your first payment has already been refunded. Confirm to finish cancelling your subscription immediately.",
      existingRefundId: matchingRefunds[0]?.id || "",
      ...base,
    };
  }
  if (refundedTotal > 0) {
    return fail("partial_refund_exists", "A partial refund already exists for this payment. Please contact support to finish this.", base);
  }
  if (nowMs > deadlineMs) {
    return fail("window_expired", "The 7-day refund window for your first payment has passed. You can still cancel so you are not charged again.", base);
  }
  if (!chargeId && !paymentIntentId) {
    return fail("charge_not_found", "We could not find the card payment to refund. Please contact support.", base);
  }

  return {
    eligible: true,
    action: "refund_and_cancel",
    reason: "within_7_days_first_payment",
    message: "You are within 7 days of your first payment and can request a full refund.",
    ...base,
  };
}

export function formatMoney(amountMinor, currency = "usd") {
  const amount = (Number(amountMinor) || 0) / 100;
  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency: String(currency || "usd").toUpperCase(),
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${String(currency).toUpperCase()}`;
  }
}
