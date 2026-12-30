import { AsyncLocalStorage } from "node:async_hooks";

export const performanceContext = new AsyncLocalStorage();
let sequence = 0;

export function createPerformanceCollector() {
  return { aiGuard: null, id: `perf-${Date.now().toString(36)}-${++sequence}`, startedAt: Date.now(), stages: {}, aiCalls: [] };
}
export function elapsedMs(startedAt, now = Date.now()) {
  return Math.max(0, now - Number(startedAt || now));
}
export function recordStage(collector, stage, startedAt, extra = {}) {
  const ms = elapsedMs(startedAt);
  if (collector) collector.stages[stage] = (collector.stages[stage] || 0) + ms;
  console.log(`CSA PERFORMANCE ${JSON.stringify({ id: collector?.id || null, stage, elapsedMs: ms, ...extra })}`);
  return ms;
}
export function recordAiCall(call) {
  const collector = performanceContext.getStore();
  if (collector) collector.aiCalls.push(call);
  console.log(`CSA PERFORMANCE ${JSON.stringify({ id: collector?.id || null, stage: "ai_call", ...call })}`);
}
export function summarizePerformance(collector, extra = {}) {
  const stages = { ...(collector?.stages || {}) };
  const aiCalls = collector?.aiCalls || [];
  const aiMs = aiCalls.reduce((sum, call) => sum + (call.elapsedMs || 0), 0);
  const marketMs = (stages.market_reference_fetch || 0) + (stages.final_visible_sync_initial || 0);
  const dbMs = ["auth_db", "entitlement_db", "strategy_db", "journal_db"].reduce((sum, k) => sum + (stages[k] || 0), 0);
  const summary = {
    id: collector?.id || null,
    totalMs: collector ? elapsedMs(collector.startedAt) : 0,
    aiMs, aiCallCount: aiCalls.length, aiCalls, aiGuard: collector?.aiGuard?.stats?.() || null, marketMs, dbMs, stages, ...extra,
  };
  console.log(`CSA PERFORMANCE SUMMARY ${JSON.stringify(summary)}`);
  return summary;
}
