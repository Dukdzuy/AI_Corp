// Hand-written user flow for Thư viện số (bodies from the controller/service parameter types).
//   node manual-flows.mjs <projectDir>   (after npm install)
import { spawn, spawnSync } from 'node:child_process';
const dir = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const steps = [
  ['/api/student/handle-tim-kiem-tai-lieu-so', { keyword: 'clean' }],
  ['/api/student/handle-quan-ly-danh-muc-tai-lieu', { action: 'CREATE', id: 'd2', documentId: 'DOC002', title: 'Lập trình hướng đối tượng', author: 'Nguyễn Văn B', category: 'Programming' }],
  ['/api/student/handle-quan-ly-danh-muc-tai-lieu', { action: 'UPDATE', id: 'd2', title: 'Phân tích thiết kế hướng đối tượng' }],
  ['/api/student/handle-tim-kiem-tai-lieu-so', { category: 'Programming' }],
  ['/api/student/handle-muon-tai-lieu-so', { studentId: 's1', documentId: 'd1' }],
  ['/api/student/handle-muon-tai-lieu-so', { studentId: 's1', documentId: 'd1' }],
  ['/api/student/handle-tra-tai-lieu-so', { studentId: 's1', documentId: 'd1' }],
  ['/api/student/handle-bao-cao-thong-ke-muon-tra', { startDate: '2026-01-01', endDate: '2027-01-01' }],
  ['/api/student/handle-quan-ly-danh-muc-tai-lieu', { action: 'DELETE', id: 'd2' }],
];
const child = spawn('npm start', { cwd: dir, shell: true, env: { ...process.env, PORT: '4950' } });
const url = 'http://127.0.0.1:4950';
for (let i = 0; i < 60; i++) { await sleep(1000); try { if ((await fetch(url + '/health')).ok) break; } catch {} }
console.log('GET /api ->', (await (await fetch(url + '/api')).text()).slice(0, 400));
for (const [route, body] of steps) {
  const res = await fetch(url + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  console.log(`${res.status} ${route} ${JSON.stringify(body)}\n    -> ${(await res.text()).replace(/\s+/g, ' ').slice(0, 300)}`);
}
spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
