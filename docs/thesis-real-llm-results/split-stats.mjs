// Platform-time stats per role over phase6 + phase7 + phase5 (run 2); QC split by Jest execution
import fs from 'node:fs';
const load = (f, jest) => JSON.parse(fs.readFileSync(f, 'utf8')).steps.filter((s) => s.status === 'completed').map((s) => ({ ...s, jest }));
const steps = [...load('phase6/collected.json', false), ...load('phase7/collected.json', true), ...load('phase5/collected.json', true)];
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]; };
const groups = {};
for (const s of steps) {
  const k = s.agentRole === 'QC' ? (s.jest ? 'QC (có chạy Jest)' : 'QC (không chạy Jest)') : s.agentRole;
  (groups[k] ||= []).push(s);
}
const row = (k, r) => { const p = r.map((x) => x.platformMs); return `| ${k} | ${r.length} | ${pct(p, .5)} | ${pct(p, .95)} | ${Math.max(...p)} | ${p.filter((x) => x > 2000).length} |`; };
console.log('| Vai trò | Số bước | p50 nền tảng (ms) | p95 nền tảng (ms) | Lớn nhất (ms) | > 2 s |\n|---|--:|--:|--:|--:|--:|');
for (const k of ['CEO', 'BA', 'ARCHITECT', 'PM', 'DEV', 'QC (không chạy Jest)', 'QC (có chạy Jest)', 'QA', 'MARKETING']) if (groups[k]) console.log(row(k, groups[k]));
console.log(row('**Tổng**', steps));
const l = steps.map((s) => s.llmMs);
console.log(`\nChờ LLM mỗi bước (136 bước): p50 ${pct(l, .5)} ms, p95 ${pct(l, .95)} ms, lớn nhất ${Math.max(...l)} ms`);
const calls = [];
for (const f of ['phase6', 'phase7', 'phase5']) { /* per-call latency */ }
