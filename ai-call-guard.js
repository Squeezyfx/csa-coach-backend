import crypto from "node:crypto";

// Per-request AI guard: identical prompts share one in-flight/completed call,
// and expensive stages have hard caps. A second attempt is allowed only after
// a genuine failure (throw/timeout), never after a successful response for
// full_visual_review. Validation succeeds once only; a second attempt is
// allowed only after a genuine failure, never as a rescue/second opinion.
export const AI_CALL_CAPS = Object.freeze({
  chart_validation: { maxAttempts: 2, maxSuccesses: 1 },
  full_visual_review: { maxAttempts: 2, maxSuccesses: 1 },
  chart_header: { maxAttempts: 2, maxSuccesses: 2 },
  vision: { maxAttempts: 6, maxSuccesses: 6 },
});
export function aiCallKey({label,provider,model,systemPrompt,userText,imageBase64,mimeType,maxTokens}) {
  const h=crypto.createHash("sha256");
  for (const part of [label,provider,model,mimeType,String(maxTokens),systemPrompt,userText]) { h.update(String(part||"")); h.update("\0"); }
  h.update(String(imageBase64||""));
  return h.digest("hex");
}
export function createAiCallGuard(caps=AI_CALL_CAPS) {
  const byKey=new Map(); const attempts=new Map(); const successes=new Map(); let deduped=0; let capped=0;
  return {
    async run({key,label,fn}) {
      if (byKey.has(key)) { deduped++; return byKey.get(key); }
      const cap=caps[label]||caps.vision;
      if ((attempts.get(label)||0)>=cap.maxAttempts || (successes.get(label)||0)>=cap.maxSuccesses) {
        capped++; const e=new Error(`AI call cap reached for ${label}`); e.code="AI_CALL_CAP"; e.label=label; throw e;
      }
      attempts.set(label,(attempts.get(label)||0)+1);
      const promise=(async()=>{ const result=await fn(); successes.set(label,(successes.get(label)||0)+1); return result; })();
      byKey.set(key,promise);
      try { return await promise; } catch(e) { byKey.delete(key); throw e; }
    },
    stats(){ return {deduped,capped,attempts:Object.fromEntries(attempts),successes:Object.fromEntries(successes)}; }
  };
}
export function aiTimeoutMs(label) {
  if (label==="chart_validation") return 15000;
  if (label==="full_visual_review") return 25000;
  return 20000;
}
