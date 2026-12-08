import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../cloudflare/worker.js';

const passwords = Object.fromEntries([
  ['meera', 'patient-passphrase-for-worker-test-01'],
  ['dr-lee', 'doctor-passphrase-for-worker-test-02'],
  ['admin', 'administrator-passphrase-worker-test-03'],
  ['caregiver', 'caregiver-passphrase-worker-test-04'],
  ['pharmacy', 'pharmacy-passphrase-worker-test-05'],
  ['lab', 'diagnostic-lab-passphrase-worker-test-06'],
]);

function d1Mock() {
  const db = new DatabaseSync(':memory:');
  return {
    raw: db,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() { return db.prepare(sql).get(...values); },
        async all() { return { results: db.prepare(sql).all(...values) }; },
        async run() { const result = db.prepare(sql).run(...values); return { success: true, meta: { changes: result.changes } }; },
      };
    },
    async batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = [];
        for (const statement of statements) out.push(await statement.run());
        db.exec('COMMIT');
        return out;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  };
}

async function setup(t, ai = { async run(model, args) {
  assert.equal(model, '@cf/meta/llama-3.2-3b-instruct');
  assert.equal(args.response_format.type, 'json_object');
  return { response: JSON.stringify({
    summary: 'Synthetic recovery at home.', restrictions: ['Follow the written restrictions.'], language: 'en',
    instructions: [
      { type: 'medication', title: 'Take medication exactly as listed on the approved label.', due: 'Date not specified' },
      { type: 'appointment', title: 'Contact clinic for follow-up.', due: '2026-12-07' },
      { type: 'diagnostic', title: 'Ask the lab to schedule the ordered test.', due: 'Date not specified' },
      { type: 'recovery', title: 'Follow the written recovery instructions.', due: 'Date not specified' },
    ],
  }) };
} }) {
  const database = d1Mock();
  database.raw.exec(await readFile(new URL('../cloudflare/migrations/0001_medbridge.sql', import.meta.url), 'utf8'));
  const env = { DB: database, AI: ai, MEDBRIDGE_WORKERS_AI_ENABLED: ai ? 'true' : 'false', MEDBRIDGE_DEMO_PASSWORDS_JSON: JSON.stringify(passwords), ASSETS: { async fetch() { return new Response('<html>Medbridge</html>', { headers: { 'content-type': 'text/html' } }); } } };
  t.after(() => database.raw.close());
  async function send(path, { method = 'GET', body, cookie } = {}) {
    const headers = new Headers();
    if (body !== undefined) headers.set('content-type', 'application/json');
    if (cookie) headers.set('cookie', cookie);
    return worker.fetch(new Request(`https://medbridge.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  }
  async function login(username, password = passwords[username]) {
    const response = await send('/api/login', { method: 'POST', body: { username, password } });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
    return cookie.split(';')[0];
  }
  return { database, env, send, login };
}

test('Cloudflare Worker preserves the patient-to-doctor approval flow with live AI, D1 persistence, caregiver consent, and tool trace', async t => {
  const { database, send, login } = await setup(t);
  assert.equal((await send('/healthz')).status, 200);
  assert.equal((await send('/')).status, 200);
  assert.equal((await send('/api/state')).status, 401);
  assert.equal((await send('/api/login', { method: 'POST', body: { username: 'meera', password: 'wrong-password' } })).status, 401);

  const patient = await login('meera');
  const sourceMarker = 'WORKER_RAW_SOURCE_SENTINEL';
  const upload = await send('/api/upload', { method: 'POST', cookie: patient, body: {
    text: `Patient: Fictional\nSummary: Stable at home ${sourceMarker}`, consent: true, caregiverConsent: true,
  } });
  assert.equal(upload.status, 201);
  const { recordId } = await upload.json();
  const extract = await send('/api/extract', { method: 'POST', cookie: patient, body: { recordId, text: `Synthetic discharge ${sourceMarker}` } });
  assert.equal(extract.status, 200);
  const extracted = (await extract.json()).extraction;
  assert.equal(extracted.mode, 'live-ai-workers-ai');
  assert.equal(extracted.verification, 'unverified');
  assert.equal(extracted.instructions.length, 4);
  assert.equal(database.raw.prepare('SELECT payload FROM records WHERE id=?').get(recordId).payload.includes(sourceMarker), false);
  assert.equal(database.raw.prepare('SELECT payload FROM audit').all().some(row => row.payload.includes(sourceMarker)), false);

  const correctedItems = extracted.instructions.map(item => ({ ...item }));
  correctedItems[1].title = 'Call the clinic to arrange the follow-up visit.';
  assert.equal((await send('/api/correct', { method: 'POST', cookie: patient, body: { recordId, instructions: correctedItems } })).status, 200);
  assert.equal((await send('/api/doctor-approve', { method: 'POST', cookie: patient, body: { recordId } })).status, 403);
  assert.equal((await send('/api/coordinate', { method: 'POST', cookie: patient, body: { recordId, patientApproved: false } })).status, 400);

  const doctor = await login('dr-lee');
  assert.equal((await send('/api/doctor-approve', { method: 'POST', cookie: doctor, body: { recordId } })).status, 200);
  const patientReauth = await login('meera');
  const coordinated = await send('/api/coordinate', { method: 'POST', cookie: patientReauth, body: { recordId, patientApproved: true } });
  assert.equal(coordinated.status, 200);
  const result = await coordinated.json();
  assert.equal(result.tasks.length, 4);
  assert.ok(result.run.trace.some(entry => entry.phase === 'tool_call' && entry.detail.tool === 'createCoordinationTasks'));
  assert.ok(result.run.trace.some(entry => entry.phase === 'tool_call' && entry.detail.tool === 'flagMissedFollowups'));
  assert.equal(result.tasks.filter(task => task.status === 'missed').length, 1);
  assert.equal(result.escalations.length, 1);
  assert.equal((await send('/api/coordinate', { method: 'POST', cookie: patientReauth, body: { recordId, patientApproved: true } })).status, 409);

  const stateResponse = await send('/api/state', { cookie: patientReauth });
  const state = await stateResponse.json();
  assert.equal(state.actor, 'patient');
  assert.equal(state.aiProvider, 'workers-ai');
  assert.equal(state.tasks.length, 4);
  assert.equal((await send('/api/report', { cookie: patientReauth })).status, 200);
  const caregiver = await login('caregiver');
  const caregiverState = await (await send('/api/state', { cookie: caregiver })).json();
  assert.equal(caregiverState.records.length, 1);
  assert.equal(caregiverState.tasks.length, 4);
  const pharmacy = await login('pharmacy');
  const pharmacyState = await (await send('/api/state', { cookie: pharmacy })).json();
  assert.equal(pharmacyState.records.length, 0);
  assert.ok(pharmacyState.tasks.every(task => task.type === 'medication'));
  assert.equal((await send('/api/doctor-approve', { method: 'POST', cookie: pharmacy, body: { recordId } })).status, 403);

  // Repeated Worker requests reload the persisted state from the same D1 binding.
  assert.equal((await send('/api/state', { cookie: patientReauth })).status, 200);
  assert.equal((await send('/api/logout', { method: 'POST', cookie: patientReauth })).status, 200);
  assert.equal((await send('/api/state', { cookie: patientReauth })).status, 401);
});

test('Worker rejects client role claims, withholds non-consented caregiver cases, and fails clearly when Workers AI is absent', async t => {
  const { send, login, database } = await setup(t, null);
  const forged = await send('/api/login', { method: 'POST', body: { username: 'meera', password: passwords.meera, role: 'doctor' } });
  assert.equal(forged.status, 200);
  const forgedCookie = forged.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await send('/api/state', { cookie: forgedCookie })).json()).actor, 'patient');
  const patient = await login('meera');
  const upload = await send('/api/upload', { method: 'POST', cookie: patient, body: { text: 'Synthetic summary', consent: true, caregiverConsent: false } });
  const { recordId } = await upload.json();
  const notConfigured = await send('/api/extract', { method: 'POST', cookie: patient, body: { recordId, text: 'Synthetic summary' } });
  assert.equal(notConfigured.status, 503);
  const caregiver = await login('caregiver');
  const state = await (await send('/api/state', { cookie: caregiver })).json();
  assert.equal(state.actor, 'caregiver');
  assert.deepEqual(state.records, []);
  assert.equal((await send('/api/state')).status, 401);
  assert.equal(database.raw.prepare('SELECT COUNT(*) AS n FROM records').get().n, 1);
});
