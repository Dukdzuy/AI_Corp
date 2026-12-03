// Step-duration statistics per role over several collected runs (completed agent steps only)
import fs from 'node:fs';
const files = process.argv.slice(2);
const steps = files.flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')).steps.filter((s) => s.status === 'completed'));
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]; };
const rows = {};
for (const s of steps) (rows[s.agentRole] ||= []).push(s);
const order = ['CEO', 'BA', 'ARCHITECT', 'PM', 'DEV', 'QC', 'QA', 'MARKETING'];
const line = (name, r) => {
  const d = r.map((x) => x.durationMs), p = r.map((x) => x.platformMs), l = r.map((x) => x.llmMs);
  return `| ${name} | ${r.length} | ${r.reduce((a, x) => a + x.llmCalls, 0)} | ${pct(d, .5)} | ${pct(d, .95)} | ${Math.max(...d)} | ${pct(l, .5)} | ${pct(p, .5)} | ${pct(p, .95)} | ${Math.max(...p)} | ${p.filter((x) => x > 2000).length} |`;
};
console.log('| Vai trò | Số bước | Lần gọi LLM | p50 tổng (ms) | p95 tổng (ms) | Lớn nhất tổng (ms) | p50 chờ LLM (ms) | p50 nền tảng (ms) | p95 nền tảng (ms) | Lớn nhất nền tảng (ms) | Bước > 2 s (nền tảng) |');
console.log('|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|');
for (const r of order) if (rows[r]) console.log(line(r, rows[r]));
console.log(line('**Tất cả**', steps));
