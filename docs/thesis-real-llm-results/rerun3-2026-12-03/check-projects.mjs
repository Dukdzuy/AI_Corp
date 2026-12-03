// Runs each generated project outside the platform, like a user would:
//   npm install; npx jest; npm start (PORT) + GET /health, GET /api, then EVERY POST route once
//   with a plausible JSON body built from the fields the handler / service method reads.
//   node check-projects.mjs <workspaceProjectsDir> <out.json> <id>[=label] ...
// Runs in the project folder itself (node_modules is created there, like a user's `npm install`);
// the temporary Jest report .check-jest.json is removed afterwards.
// "Real result" = 2xx and a body that is not {error: ...}. Bodies that are null (void methods)
// are counted as real but reported separately.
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
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

// ---- plausible request bodies -------------------------------------------------------------
function readSources(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts')) out.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(path.join(dir, 'src'));
  return out.join('\n');
}
/** Text of the method `name` (first occurrence with a body) */
function methodBody(src, name) {
  const re = new RegExp(`\\b${name}\\s*\\(([^)]*)\\)[^{;]*\\{`, 'g');
  const m = re.exec(src);
  if (!m) return null;
  let depth = 1, i = m.index + m[0].length;
  while (i < src.length && depth) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; }
  return { params: m[1], body: src.slice(m.index + m[0].length, i - 1) };
}
function interfaceFields(src, typeName) {
  const m = new RegExp(`(?:interface|type|class)\\s+${typeName}\\b[^{]*\\{([\\s\\S]*?)\\n\\}`).exec(src);
  if (!m) return {};
  const fields = {};
  for (const f of m[1].matchAll(/^\s*(?:public |readonly |private )*(\w+)\??\s*:\s*([^;=\n]+)/gm)) fields[f[1]] = f[2].trim();
  return fields;
}
function fieldsOf(src, method) {
  const fields = {};
  const found = methodBody(src, method);
  if (!found) return fields;
  const { params, body } = found;
  // typed parameter: (input: { a: string; b: number }) or (input: CreateOrderDto)
  const inline = /:\s*\{([^}]*)\}/.exec(params);
  if (inline) for (const f of inline[1].matchAll(/(\w+)\??\s*:\s*([^;,]+)/g)) fields[f[1]] = f[2].trim();
  const named = /:\s*([A-Z]\w+)/.exec(params);
  if (named && !['Promise', 'Request', 'Response'].includes(named[1])) Object.assign(fields, interfaceFields(src, named[1]));
  const paramNames = [...params.matchAll(/(\w+)\s*[?:]/g)].map((m) => m[1]);
  const vars = ['input', 'request', 'req', 'dto', 'data', 'command', 'params', 'body', 'payload', ...paramNames].join('|');
  for (const f of body.matchAll(new RegExp(`\\b(?:${vars})(?:\\.body)?\\??\\.(\\w+)`, 'g'))) fields[f[1]] ??= '';
  for (const d of body.matchAll(new RegExp(`\\{([^}]+)\\}\\s*=\\s*(?:${vars})\\b`, 'g')))
    for (const n of d[1].split(',')) { const k = n.split(/[:=]/)[0].trim(); if (/^\w+$/.test(k)) fields[k] ??= ''; }
  // the handler only delegates: follow this.service.x(...)
  const call = /this\.\w+\.(\w+)\(/.exec(body);
  if (call && Object.keys(fields).length === 0 && call[1] !== method) Object.assign(fields, fieldsOf(src, call[1]));
  // simple positional parameters (id: string, quantity: number)
  if (Object.keys(fields).length === 0) for (const p of params.matchAll(/(\w+)\??\s*:\s*(string|number|boolean|Date)\b/g)) fields[p[1]] = p[2];
  delete fields.length;
  return fields;
}
function valueFor(name, type, ids) {
  const n = name.toLowerCase(), t = (type || '').toLowerCase();
  if (/id$/.test(n) || n === 'id') return ids.get(n.replace(/id$/, '')) ?? ids.get('*') ?? 'id-1';
  if (t.includes('[]') || /^(items|lines|ids|list|books|tags)$/.test(n)) return [{ id: ids.get('*') ?? 'id-1', quantity: 1 }];
  if (t.includes('boolean') || /^(is|has|can)[A-Z_]|active|confirmed|paid$/.test(name)) return true;
  if (t.includes('date') || /date|time|at$|deadline|due/.test(n)) return new Date(Date.now() + 3 * 86400000).toISOString();
  if (t.includes('number') || /amount|price|total|fee|quantity|qty|count|stock|copies|age|rating|duration|capacity|limit|number|cost|budget/.test(n)) return /amount|price|total|fee|cost|budget/.test(n) ? 100 : 2;
  if (/email/.test(n)) return 'alice@example.com';
  if (/phone/.test(n)) return '+84901234567';
  if (/status/.test(n)) return 'PENDING';
  if (/reason|comment|note|description/.test(n)) return 'Requested by the customer';
  if (/name|title/.test(n)) return 'Sample ' + name;
  return 'sample-' + name;
}
// Use-case routes (controller handlers, handle*) first; among them, routes that create independent
// entities, then routes that use them, then queries, then the rest. Routes exposing services or
// repositories directly come last, so they cannot pollute the in-memory state first.
const rank = (r) =>
  (/^handle/.test(r.handler) ? 0 : 10) +
  (/creat|add|register|publish|new|open|record/i.test(r.handler) ? 0
    : /place|submit|issue|book|borrow|reserv|schedul|save/i.test(r.handler) ? 1
    : /get|find|list|search|view|browse|track|report/i.test(r.handler) ? 2 : 3);
function collectIds(body, ids, routePath) {
  const visit = (o, key) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach((x) => visit(x, key));
    if (typeof o.id === 'string' || typeof o.id === 'number') {
      ids.set('*', o.id);
      ids.set((key || routePath.split('/')[2] || '').replace(/-/g, '').toLowerCase(), o.id);
    }
    for (const [k, v] of Object.entries(o)) {
      if (/id$/i.test(k) && k.toLowerCase() !== 'id' && (typeof v === 'string' || typeof v === 'number')) ids.set(k.toLowerCase().replace(/id$/, ''), v);
      if (v && typeof v === 'object') visit(v, k);
    }
  };
  visit(body);
}

// ---- main --------------------------------------------------------------------------------------
const results = [];
let port = 4800;
for (const arg of ids) {
  const [id, label = id] = arg.split('=');
  const dir = path.join(base, id);
  const row = { id, label };
  results.push(row);
  console.log(`\n=== ${label} (${id})`);
  if (!fs.existsSync(path.join(dir, 'package.json'))) { row.note = 'no package.json'; console.log(row.note); continue; }
  const src = readSources(dir);
  row.stubServices = (src.match(/Not implemented: UC-/g) || []).length;

  const inst = sh('npm install --no-audit --no-fund --loglevel=error', dir);
  row.npmInstall = inst.code === 0 ? 'ok' : `exit ${inst.code}`;
  if (inst.code !== 0) row.npmInstallOutput = tail(inst.out);

  const report = path.join(dir, '.check-jest.json');
  const jest = sh('npx jest --json --outputFile=.check-jest.json --ci', dir, 300000);
  row.jestExit = jest.code;
  try {
    const j = JSON.parse(fs.readFileSync(report, 'utf8'));
    Object.assign(row, { suites: `${j.numPassedTestSuites}/${j.numTotalTestSuites}`, testsPassed: j.numPassedTests, testsFailed: j.numFailedTests, testsTotal: j.numTotalTests });
    const smoke = j.testResults.find((t) => /smoke\.spec\.ts$/.test(t.name));
    row.smoke = smoke ? (smoke.status === 'passed' ? 'passed' : `failed: ${tail(strip(smoke.message || ''), 600)}`) : 'absent';
    row.failedTests = j.testResults.flatMap((t) => (t.assertionResults || []).filter((a) => a.status === 'failed').map((a) => `${path.basename(t.name)}: ${a.title}: ${strip((a.failureMessages || [''])[0]).split('\n')[0].slice(0, 200)}`));
    row.failedSuites = j.testResults.filter((t) => t.status !== 'passed' && !(t.assertionResults || []).length).map((t) => `${path.basename(t.name)}: ${strip(t.message || '').replace(/\s+/g, ' ').slice(0, 300)}`);
    fs.rmSync(report, { force: true });
  } catch { row.jestOutput = tail(jest.out); }
  // tests without an assertion (counted as passing by Jest)
  const testsDir = path.join(dir, 'tests');
  const specs = fs.existsSync(testsDir) ? fs.readdirSync(testsDir).filter((f) => /\.spec\.ts$/.test(f) && !/smoke/.test(f)).map((f) => fs.readFileSync(path.join(testsDir, f), 'utf8')).join('\n') : '';
  row.ucTests = (specs.match(/\b(it|test)\(/g) || []).length;
  row.ucTestsEmpty = (specs.match(/\bit\([^\n]*async \(\) => \{\s*(\/\*[^*]*\*\/)?\s*\}\)/g) || []).length;
  console.log(`npm install ${row.npmInstall}; jest ${row.testsPassed}/${row.testsTotal} passed, ${row.testsFailed} failed; smoke ${String(row.smoke).slice(0, 60)}; UC tests ${row.ucTests} (${row.ucTestsEmpty} empty); stub methods ${row.stubServices}`);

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
    const api = await fetch(`${url}/api`);
    const apiText = await api.text();
    row.api = { status: api.status, body: tail(apiText, 1500) };
    let routes = [];
    try { routes = JSON.parse(apiText).routes || []; } catch {}
    row.home = (await fetch(`${url}/`)).status;
    const idPool = new Map();
    row.routes = [];
    for (const r of [...routes].sort((a, b) => rank(a) - rank(b))) {
      const fields = fieldsOf(src, r.handler);
      const body = Object.fromEntries(Object.entries(fields).map(([k, t]) => [k, valueFor(k, t, idPool)]));
      let status = 0, text = '';
      try {
        const res = await fetch(url + r.path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        status = res.status; text = await res.text();
      } catch (e) { text = String(e); }
      let parsed; try { parsed = JSON.parse(text); } catch { parsed = text; }
      const real = status >= 200 && status < 300 && !(parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'error' in parsed);
      if (real) collectIds(parsed, idPool, r.path);
      row.routes.push({ path: r.path, body, status, real, nullBody: parsed === null, response: tail(text, 300) });
    }
    row.routesReal = row.routes.filter((x) => x.real).length;
    row.routesRealNonNull = row.routes.filter((x) => x.real && !x.nullBody).length;
    row.routesTotal = row.routes.length;
    const uc = row.routes.filter((x) => /\/handle-/.test(x.path));
    row.ucRoutesReal = uc.filter((x) => x.real).length;
    row.ucRoutesTotal = uc.length;
    row.notImplemented = row.routes.filter((x) => /Not implemented/.test(x.response)).length;
  } else {
    row.startLog = tail(log, 1500);
    row.startExit = exited;
  }
  console.log(`server: ${row.serverStarts ? `yes; use-case routes real ${row.ucRoutesReal}/${row.ucRoutesTotal}; all routes real ${row.routesReal}/${row.routesTotal} (non-null ${row.routesRealNonNull}), "Not implemented" ${row.notImplemented}` : 'NO: ' + tail(log, 400)}`);
  for (const r of row.routes || []) console.log(`  ${r.real ? 'REAL' : '    '} ${r.status} ${r.path} ${JSON.stringify(r.body).slice(0, 90)} -> ${r.response.replace(/\s+/g, ' ').slice(0, 110)}`);
  if (child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
}
fs.writeFileSync(outFile, JSON.stringify(results, null, 2));
