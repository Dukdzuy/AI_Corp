// Collects the measurements of a real-LLM run from one database (read-only queries) and the API.
//   node collect.mjs <database> <outFile.json> [apiUrl] [adminPassword]
// Per project: run status, duration, OOAD gate, QC/QA results, DEV/QA loops, tokens, cost.
// Per step: duration, LLM wait (sum of ApiUsageLog.responseTimeMs of the same project+role
// inside the step's time window) and platform time = duration - LLM wait.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const [db, outFile, apiArg, pwArg] = process.argv.slice(2);
const API = (apiArg || 'http://localhost:3000/api').replace(/\/$/, '');
const sql = (q) => {
  const out = execFileSync('docker', ['exec', '-i', 'ai-corp-postgres', 'psql', '-U', 'postgres', '-d', db, '-At', '-c',
    `select coalesce(json_agg(t), '[]'::json) from (${q}) t`], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return JSON.parse(out.trim());
};

const projects = sql(`select p.id, p.name, p.status, p."createdAt" from "Project" p order by p."createdAt"`);
const runs = sql(`select id, "projectId", status, "startedAt", "completedAt", "parentRunId" from "WorkflowRun"`);
const steps = sql(`select s.id, r."projectId", s."workflowRunId", s."nodeId", s."agentRole", s.status, s."retryCount",
  s."startedAt", s."completedAt", s."durationMs", left(s.error, 300) as error,
  (s.output->>'qa_approved') as qa_approved
  from "WorkflowStep" s join "WorkflowRun" r on r.id = s."workflowRunId" order by s."startedAt"`);
const usage = sql(`select "projectId", "agentRole", "actualModelUsed", "actualProvider", "isFallbackTriggered",
  "promptTokens", "completionTokens", "totalTokens", "actualCost"::float as cost, "responseTimeMs", "createdAt"
  from "ApiUsageLog" order by "createdAt"`);
const agents = sql(`select role, "modelRouteConfig" from "Agent" order by role`);

let token = null;
try {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@aicorp.com', password: pwArg || process.env.ADMIN_PASSWORD || 'admin123' }) });
  token = (await r.json()).accessToken;
} catch { /* API down: metrics from the database only */ }
const get = async (p) => {
  if (!token) return null;
  const r = await fetch(API + p, { headers: { Authorization: `Bearer ${token}` } });
  return r.ok ? r.json() : null;
};

const ts = (s) => (s ? new Date(s.endsWith('Z') ? s : s + 'Z').getTime() : null);
const stepRows = steps.filter((s) => s.agentRole && s.durationMs != null).map((s) => {
  const from = ts(s.startedAt), to = ts(s.completedAt) + 1000;
  const calls = usage.filter((u) => u.projectId === s.projectId && u.agentRole === s.agentRole && ts(u.createdAt) >= from && ts(u.createdAt) <= to);
  const llmMs = calls.reduce((a, u) => a + u.responseTimeMs, 0);
  return { ...s, llmCalls: calls.length, llmMs, platformMs: Math.max(0, s.durationMs - llmMs) };
});

const result = [];
for (const p of projects) {
  const top = runs.filter((r) => r.projectId === p.id && !r.parentRunId).sort((a, b) => ts(a.startedAt) - ts(b.startedAt))[0];
  const ps = steps.filter((s) => s.projectId === p.id);
  const pu = usage.filter((u) => u.projectId === p.id);
  const qa = ps.filter((s) => s.agentRole === 'QA' && s.status === 'completed');
  const metrics = await get(`/ooad-metrics/project/${p.id}`);
  const quality = await get(`/projects/${p.id}/code-quality`);
  result.push({
    name: p.name, id: p.id, projectStatus: p.status, runStatus: top?.status,
    durationS: top?.completedAt ? Math.round((ts(top.completedAt) - ts(top.startedAt)) / 1000) : null,
    steps: ps.filter((s) => s.agentRole).length,
    failedSteps: ps.filter((s) => s.status === 'failed').map((s) => `${s.agentRole}/${s.nodeId}: ${s.error}`),
    stepRetries: ps.reduce((a, s) => a + (s.retryCount || 0), 0),
    devRuns: ps.filter((s) => s.agentRole === 'DEV').length,
    qaReviews: qa.length,
    qaVerdicts: qa.map((s) => s.qa_approved),
    gatePassRate: metrics?.gatePassRate ?? null, lastGateScore: metrics?.lastGateScore ?? null,
    useCases: metrics?.useCaseCount ?? null, entities: metrics?.entityCount ?? null, patterns: metrics?.patternCount ?? null,
    ucTestCoverage: metrics?.testCoverage ?? null, traceability: metrics?.traceability ?? null,
    codeQualityScore: quality?.score ?? null,
    llmCalls: pu.length, tokens: pu.reduce((a, u) => a + u.totalTokens, 0),
    promptTokens: pu.reduce((a, u) => a + u.promptTokens, 0), completionTokens: pu.reduce((a, u) => a + u.completionTokens, 0),
    cost: +pu.reduce((a, u) => a + u.cost, 0).toFixed(6), llmMs: pu.reduce((a, u) => a + u.responseTimeMs, 0),
    fallbacks: pu.filter((u) => u.isFallbackTriggered).length,
    models: [...new Set(pu.map((u) => `${u.agentRole}:${u.actualModelUsed}`))],
  });
}

const pct = (arr, q) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]; };
const byRole = {};
for (const s of stepRows.filter((s) => s.status === 'completed')) (byRole[s.agentRole] ||= []).push(s);
const roleStats = Object.entries(byRole).map(([role, rows]) => {
  const d = rows.map((r) => r.durationMs), l = rows.map((r) => r.llmMs), pl = rows.map((r) => r.platformMs);
  return { role, steps: rows.length, p50: pct(d, 0.5), p95: pct(d, 0.95), max: Math.max(...d),
    llmP50: pct(l, 0.5), platformP50: pct(pl, 0.5), platformP95: pct(pl, 0.95), platformMax: Math.max(...pl),
    llmCalls: rows.reduce((a, r) => a + r.llmCalls, 0) };
});
const all = stepRows.filter((s) => s.status === 'completed');
const overall = { steps: all.length, p50: pct(all.map((s) => s.durationMs), 0.5), p95: pct(all.map((s) => s.durationMs), 0.95),
  p99: pct(all.map((s) => s.durationMs), 0.99), max: Math.max(...all.map((s) => s.durationMs)),
  platformP50: pct(all.map((s) => s.platformMs), 0.5), platformP95: pct(all.map((s) => s.platformMs), 0.95),
  platformMax: Math.max(...all.map((s) => s.platformMs)), over2sPlatform: all.filter((s) => s.platformMs > 2000).map((s) => `${s.agentRole}/${s.nodeId} ${s.platformMs}ms`) };

fs.writeFileSync(outFile, JSON.stringify({ db, collectedAt: new Date().toISOString(), agents, projects: result, roleStats, overall, steps: stepRows }, null, 2));
console.table(result.map(({ name, runStatus, durationS, steps, devRuns, qaReviews, gatePassRate, ucTestCoverage, llmCalls, tokens, cost, stepRetries }) =>
  ({ name, runStatus, durationS, steps, devRuns, qaReviews, gatePassRate, ucTestCoverage, llmCalls, tokens, cost, stepRetries })));
console.table(roleStats);
console.log(overall);
