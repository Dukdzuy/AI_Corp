// Coverage of src/domain from a Jest coverage-summary.json (same scope as the ./src/domain/ threshold)
const s = require(process.argv[2]);
const a = { lines: [0, 0], statements: [0, 0], functions: [0, 0], branches: [0, 0] };
let n = 0;
for (const [f, v] of Object.entries(s)) {
  if (!f.split(String.fromCharCode(92)).join('/').includes('/src/domain/')) continue;
  n++;
  for (const k in a) { a[k][0] += v[k].covered; a[k][1] += v[k].total; }
}
for (const k in a) console.log('domain', k, (100 * a[k][0] / a[k][1]).toFixed(1) + '%');
console.log('files', n);
