import test from "node:test"; import assert from "node:assert/strict";
import { createAiCallGuard, aiCallKey, aiTimeoutMs } from "../ai-call-guard.js";
test("identical parallel calls dedupe to one", async()=>{ const g=createAiCallGuard(); let n=0; const fn=async()=>{n++; await new Promise(r=>setTimeout(r,20)); return 42}; const [a,b]=await Promise.all([g.run({key:"k",label:"full_visual_review",fn}),g.run({key:"k",label:"full_visual_review",fn})]); assert.equal(n,1); assert.equal(a,42); assert.equal(b,42); assert.equal(g.stats().deduped,1); });
test("full review and validation success cap 1", async()=>{ const g=createAiCallGuard(); await g.run({key:"a",label:"full_visual_review",fn:async()=>1}); await assert.rejects(g.run({key:"b",label:"full_visual_review",fn:async()=>2}),/cap/); await g.run({key:"c",label:"chart_validation",fn:async()=>1}); await assert.rejects(g.run({key:"d",label:"chart_validation",fn:async()=>2}),/cap/); });
test("genuine failure allows one retry, key stable, timeouts bounded", async()=>{ const g=createAiCallGuard(); await assert.rejects(g.run({key:"a",label:"full_visual_review",fn:async()=>{throw new Error("timeout")}})); assert.equal(await g.run({key:"a",label:"full_visual_review",fn:async()=>7}),7); const base={label:"chart_validation",provider:"claude",model:"m",systemPrompt:"s",userText:"u",imageBase64:"abc",mimeType:"image/png",maxTokens:750}; assert.equal(aiCallKey(base),aiCallKey({...base})); assert.notEqual(aiCallKey(base),aiCallKey({...base,userText:"x"})); assert.ok(aiTimeoutMs("chart_validation")<=15000); });
test("integration: malformed first validation retries once, succeeds once, rescue capped", async()=>{
  // Simulates readChartDetectionResponse + rescue through the guard exactly
  // as server.js wires it (19cc9dc regression: first Haiku response truncated
  // at max_tokens, retry hit AI_CALL_CAP, review stopped before validation).
  const { isStructuredPostTrade, parseStructuredTrade } = await import("../beginner-feedback.js");
  for (const body of [
    { direction:"sell", entryPrice:"1.1359", stopLoss:"1.1383", exitPrice:"1.12408" },
    { direction:"sell", entryPrice:"111.62", stopLoss:"111.73", takeProfit:"110.92", exitPrice:"111.19" },
  ]) assert.equal(isStructuredPostTrade("post-trade", parseStructuredTrade(body)), true);
  const decode=(r)=>{ if(r?.raw?.stop_reason==="max_tokens") return null; try{const v=JSON.parse(r.text); return typeof v.isTradingChart==="boolean"?v:null;}catch{return null;} };
  const isSuccessResponse=(r)=>Boolean(decode(r));
  const g=createAiCallGuard(); let calls=0;
  const responses=[
    { text:'{"isTradingChart":true,"detectedInstrument":"EUR', raw:{stop_reason:"max_tokens"} },
    { text:'{"isTradingChart":true,"detectedInstrument":"EUR/USD"}', raw:{stop_reason:"end_turn"} },
  ];
  const runValidation=(key)=>g.run({key,label:"chart_validation",isSuccessResponse,fn:async()=>responses[calls++]});
  let parsed=decode(await runValidation("v1"));
  assert.equal(parsed,null);
  parsed=decode(await runValidation("v2")); // retry must NOT hit AI_CALL_CAP
  assert.equal(parsed.isTradingChart,true);
  assert.equal(calls,2);
  assert.deepEqual(g.stats().attempts,{chart_validation:2});
  assert.deepEqual(g.stats().successes,{chart_validation:1});
  // A rescue/second opinion after one usable validation stays capped.
  await assert.rejects(g.run({key:"rescue",label:"chart_validation",isSuccessResponse,fn:async()=>responses[1]}),/cap/);
  assert.equal(g.stats().capped,1);
});
test("unusable response is not dedupe-cached for identical retry", async()=>{
  const g=createAiCallGuard(); let n=0;
  const fn=async()=>({ok:++n>1});
  const opts={key:"same",label:"chart_validation",isSuccessResponse:(r)=>r.ok,fn};
  assert.equal((await g.run(opts)).ok,false);
  assert.equal((await g.run(opts)).ok,true);
  assert.equal(n,2);
});
