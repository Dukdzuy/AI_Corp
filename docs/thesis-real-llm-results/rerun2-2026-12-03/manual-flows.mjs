// Hand-written user flows against the generated servers (bodies written from each controller's
// parameter types), to complement the automatic route check of check-projects.mjs.
//   node manual-flows.mjs <workspaceProjectsDir>   (after npm install in each project)
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

const base = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flows = {
  'Online Bookstore (cca51734)': ['cca51734-04a3-4102-aedb-c90ca453361f', [
    ['/api/book/handle-manage-catalogue', { id: 'b1', isbn: '978-0132350884', title: 'Clean Code', description: 'Agile craftsmanship', category: 'Software', price: 30, stockQuantity: 10, action: 'ADD' }],
    ['/api/book/handle-browse-catalogue', { category: 'Software' }],
    ['/api/book/handle-update-stock-levels', { bookId: 'b1', quantity: 12 }],
    ['/api/order/handle-place-order', { customerId: 'c1', items: [{ bookId: 'b1', quantity: 2 }], shippingAddress: { street: '1 Le Loi', city: 'HCMC', zipCode: '700000', country: 'VN' } }],
    ['/api/order/handle-cancel-order', { orderId: '$last.orderId|$last.id' }],
  ]],
  'Legacy Billing (1de76679)': ['1de76679-1667-47ee-a1ec-6ba6ab6b6d57', [
    ['/api/order/create-order', { id: 'o1', orderId: 'o1', status: 'COMPLETED', customerTaxInfo: 'TAX-1', lineItems: [{ description: 'Widget', quantity: 2, unitPrice: 50 }], totalAmount: 100 }],
    ['/api/invoice/handle-issue-invoice', { orderId: 'o1', billingAddress: '1 Le Loi', city: 'HCMC', zipCode: '700000', country: 'VN', dueDate: '2026-12-31' }],
    ['/api/invoice/handle-record-payment', { invoiceId: '$last.invoiceId|$last.id', amount: 100, currency: 'USD', paymentDate: '2026-12-10' }],
    ['/api/invoice/handle-search-invoice-history', { startDate: '2026-01-01', endDate: '2027-01-01' }],
    ['/api/invoice/handle-generate-overdue-invoice-report', { currentDate: '2027-02-01' }],
  ]],
  'Unsafe Portal (c16761ec)': ['c16761ec-2a84-4b1d-a62d-99ca5d89c643', [
    ['/api/purchase-order/handle-submit-purchase-order', { id: 'po1', orderId: 'po1', partnerId: 'p1', items: [{ productId: 'x', quantity: 3, unitPrice: 10 }] }],
    ['/api/partner/handle-track-order-status', { partnerId: 'p1', orderId: 'po1' }],
    ['/api/purchase-order/handle-approve-purchase-order', { id: 'po1', managerId: 'm1', comments: 'ok' }],
    ['/api/purchase-order/handle-submit-purchase-order', { id: 'po2', orderId: 'po2', partnerId: 'p1', items: [{ productId: 'y', quantity: 1, unitPrice: 5 }] }],
    ['/api/purchase-order/handle-cancel-purchase-order', { id: 'po2', reason: 'changed mind' }],
  ]],
  'Clinic Booking (d627f74e)': ['d627f74e-3d94-42ec-9f42-63db7fd83e15', [
    ['/api/doctor/handle-create-doctor', { id: 'd1', name: 'Dr An', credentials: 'MD' }],
    ['/api/patient/handle-register-patient', { id: 'p1', name: 'Binh', email: 'binh@example.com' }],
    ['/api/schedule/handle-publish-weekly-schedule', { doctorId: 'd1', scheduleId: 's1', startDate: '2026-12-07T08:00:00.000Z', endDate: '2026-12-11T17:00:00.000Z', timeSlots: [{ startTime: '2026-12-07T08:00:00.000Z', endTime: '2026-12-07T08:30:00.000Z' }, { startTime: '2026-12-07T09:00:00.000Z', endTime: '2026-12-07T09:30:00.000Z' }] }],
    ['/api/doctor/handle-get-doctor', { id: 'd1' }],
    ['/api/appointment/handle-book-appointment', { patientId: 'p1', doctorId: 'd1', scheduleId: 's1', slotStartTime: '2026-12-07T08:00:00.000Z' }],
    ['/api/appointment/handle-confirm-arrival', { appointmentId: '$last.appointmentId|$last.id' }],
  ]],
};

let port = 4900;
for (const [label, [id, steps]] of Object.entries(flows)) {
  const dir = path.join(base, id);
  const p = port++;
  const child = spawn('npm start', { cwd: dir, shell: true, env: { ...process.env, PORT: String(p) } });
  const url = `http://127.0.0.1:${p}`;
  for (let i = 0; i < 60; i++) { await sleep(1000); try { if ((await fetch(url + '/health')).ok) break; } catch {} }
  console.log(`\n=== ${label}`);
  let last = {};
  for (const [route, body] of steps) {
    const resolved = JSON.parse(JSON.stringify(body), (k, v) =>
      typeof v === 'string' && v.startsWith('$last.') ? v.slice(6).split('|$last.').map((f) => last?.[f]).find((x) => x != null) ?? v : v);
    const res = await fetch(url + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(resolved) });
    const text = await res.text();
    try { last = JSON.parse(text) || {}; } catch { last = {}; }
    console.log(`${res.status} ${route} ${JSON.stringify(resolved).slice(0, 100)}\n    -> ${text.replace(/\s+/g, ' ').slice(0, 260)}`);
  }
  spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
}
