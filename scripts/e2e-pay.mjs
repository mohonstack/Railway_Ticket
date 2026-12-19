/**
 * One-off end-to-end smoke: search → create booking → pay (mock sandbox)
 * → verify the server reports BOOKED + PAID with a transaction id.
 * This is exactly the data /payment/success consumes before rendering.
 * Usage: node scripts/e2e-pay.mjs [apiBaseUrl]
 */
const BASE = process.argv[2] || 'http://localhost:4100/api';

const j = async (path, opts = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body: json };
};

const fail = (msg) => { console.error(`FAIL  ${msg}`); process.exit(1); };
const ok = (msg) => console.log(`PASS  ${msg}`);

const date = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);

// 1. search
const search = await j(`/search?from=DHK&to=CTG&date=${date}&passengers=1`);
const trip = search.body?.results?.[0];
if (!trip) fail(`no search results (${search.status})`);
ok(`search ${date}: ${trip.name} #${trip.trainNumber} departs ${trip.departureTime}`);

// 2. create booking (same body shape BookClient.jsx sends)
const bookingRes = await j('/bookings', {
  method: 'POST',
  body: {
    trainNumber: trip.trainNumber,
    date,
    classCode: 'SHOVAN',
    from: 'DHK',
    to: 'CTG',
    passengers: [{ name: 'E2E Passenger', age: 30, gender: 'M' }],
    phone: '01799999999',
    email: 'e2e@example.com',
  },
});
if (bookingRes.status !== 201 && bookingRes.status !== 200) {
  fail(`create booking → ${bookingRes.status} ${JSON.stringify(bookingRes.body)}`);
}
const pnr = bookingRes.body?.booking?.pnr;
if (!pnr) fail(`no PNR in ${JSON.stringify(bookingRes.body)}`);
ok(`booking created PNR ${pnr} (${bookingRes.body.booking.status})`);

// 3. pay (with an Idempotency-Key so a same-key replay is testable)
// Unique per run: a reused key across runs would (correctly) 409 against the
// stored key of an earlier booking — the same-key replay test below still
// works because every call inside one run shares this key.
const PAY_KEY = `e2e-pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const pay = await j(`/bookings/${pnr}/pay`, {
  method: 'POST',
  body: { method: 'bkash_test', phone: '01799999999' },
  headers: { 'Idempotency-Key': PAY_KEY },
});
if (pay.status !== 200 || pay.body?.outcome !== 'PAID') {
  fail(`pay → ${pay.status} ${JSON.stringify(pay.body)}`);
}
ok(`payment settled: outcome=${pay.body.outcome} status=${pay.body.payment.status}`);

// 4. verify what /payment/success fetches
const details = await j(`/bookings/${pnr}?phone=01799999999`);
const b = details.body?.booking;
if (details.status !== 200) fail(`booking details → ${details.status}`);
if (b.status !== 'BOOKED') fail(`booking status ${b.status}, expected BOOKED`);
if (b.payment?.status !== 'PAID') fail(`payment status ${b.payment?.status}, expected PAID`);
if (!b.payment?.transactionId) fail('missing transactionId');
if (!b.totalFare) fail('missing totalFare');
ok(`success-page data: BOOKED + PAID, txn=${b.payment.transactionId}, amount=${b.totalFare} BDT, paidAt=${b.payment.paidAt}`);

// 5. duplicate payment prevention
// 5a. same Idempotency-Key replay → 200 idempotent result, same transaction
const key = PAY_KEY;
const replay = await j(`/bookings/${pnr}/pay`, {
  method: 'POST',
  body: { method: 'bkash_test', phone: '01799999999' },
  headers: { 'Idempotency-Key': key },
});
if (replay.status !== 200) fail(`replay pay → ${replay.status} ${JSON.stringify(replay.body)}`);
if (replay.body.payment?.transactionId !== b.payment.transactionId) {
  fail('replay changed the transaction id');
}
ok(`same-key replay idempotent: outcome=${replay.body.outcome}, alreadySettled=${replay.body.alreadySettled}, same txn id`);

// 5b. a NEW key for an already-paid booking → 409, never a second charge
const second = await j(`/bookings/${pnr}/pay`, {
  method: 'POST',
  body: { method: 'bkash_test', phone: '01799999999' },
  headers: { 'Idempotency-Key': 'e2e-different-key' },
});
if (second.status !== 409) {
  fail(`second distinct-key pay → ${second.status}, expected 409 ${JSON.stringify(second.body)}`);
}
ok(`distinct-key pay on PAID booking → 409 "${second.body.error}" (no duplicate charge)`);

console.log('\nE2E OK — booking → payment → verified success data all consistent.');
