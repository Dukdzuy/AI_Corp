// Runs each generated project outside the platform, like a user would:
//   npm install; npx jest; npm start (PORT) + GET /health, GET /api, POST <first route>.
//   node check-projects.mjs <workspaceProjectsDir> <out.json> <id>[=label] ...
// Runs in the project folder itself (node_modules is created there, like a user's `npm install`);
// the temporary Jest report .check-jest.json is removed afterwards.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [base, outFile, ...ids] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, cwd, timeout = 600000) => {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', timeout, maxBuffer: 1 << 26 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};
const tail = (s, n = 1500) => (s.length > n ? '…' + s.slice(-n) : s);
const results = [];
let port = 4700;

for (const arg of ids) {
  const [id, label = id] = arg.split('=');
  const dir = path.join(base, id);
  const row = { id, label };
  results.push(row);
  console.log(`\n=== ${label} (${id})`);
  if (!fs.existsSync(path.join(dir, 'package.json'))) { row.note = 'no package.json'; console.log(row.note); continue; }
  row.hasServer = fs.existsSync(path.join(dir, 'src/server.ts'));
  row.hasSmoke = fs.existsSync(path.join(dir, 'tests/smoke.spec.ts'));

  const inst = sh('npm install --no-audit --no-fund --loglevel=error', dir);
  row.npmInstall = inst.code === 0 ? 'ok' : `exit ${inst.code}`;
  if (inst.code !== 0) row.npmInstallOutput = tail(inst.out);
  console.log('npm install:', row.npmInstall);

  const report = path.join(dir, '.check-jest.json');
  const jest = sh(`npx jest --json --outputFile=.check-jest.json --ci`, dir, 300000);
  row.jestExit = jest.code;
  try {
    const j = JSON.parse(fs.readFileSync(report, 'utf8'));
    Object.assign(row, { suites: `${j.numPassedTestSuites}/${j.numTotalTestSuites}`, testsPassed: j.numPassedTests, testsFailed: j.numFailedTests, testsTotal: j.numTotalTests });
    const smoke = j.testResults.find((t) => /smoke\.spec\.ts$/.test(t.name));
    row.smoke = smoke ? (smoke.status === 'passed' ? 'passed' : `failed: ${tail(smoke.message || '', 600)}`) : 'absent';
    row.failedSuites = j.testResults.filter((t) => t.status !== 'passed').map((t) => ({ file: path.basename(t.name), message: tail(t.message || '', 700) }));
    fs.rmSync(report, { force: true });
  } catch (e) { row.jestOutput = tail(jest.out); }
  console.log(`jest: ${row.testsPassed}/${row.testsTotal} passed, ${row.testsFailed} failed, suites ${row.suites}, smoke ${String(row.smoke).slice(0, 80)}`);

  const p = port++;
  const child = spawn('npm start', { cwd: dir, shell: true, env: { ...process.env, PORT: String(p) } });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  let exited = null;
  child.on('exit', (c) => (exited = c));
  const url = `http://127.0.0.1:${p}`;
  let health = null;
  for (let i = 0; i < 60 && exited === null && !health; i++) {
    await sleep(1000);
    try { const r = await fetch(`${url}/health`); health = { status: r.status, body: await r.text() }; } catch {}
  }
  row.serverStarts = !!health;
  if (health) {
    row.health = health;
    const api = await fetch(`${url}/api`); const apiText = await api.text();
    row.api = { status: api.status, body: tail(apiText, 1200) };
    let routes = [];
    try { routes = JSON.parse(apiText).routes || []; } catch {}
    row.routeCount = routes.length;
    if (routes[0]) {
      const r = await fetch(url + routes[0].path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      row.post = { path: routes[0].path, status: r.status, body: tail(await r.text(), 600) };
    }
    const home = await fetch(`${url}/`);
    row.home = home.status;
  } else {
    row.startLog = tail(log, 1500);
    row.startExit = exited;
  }
  console.log(`server: ${row.serverStarts ? `yes, /health ${health.status} ${health.body}, routes ${row.routeCount}, POST ${row.post?.path} -> ${row.post?.status} ${row.post?.body?.slice(0, 120)}` : 'NO: ' + tail(log, 400)}`);
  if (child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
}
fs.writeFileSync(outFile, JSON.stringify(results, null, 2));
