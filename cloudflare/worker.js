const ROLES = ['patient', 'doctor', 'hospital-admin', 'caregiver', 'pharmacy', 'diagnostic-lab'];
const USERS = { meera: 'patient', 'dr-lee': 'doctor', admin: 'hospital-admin', caregiver: 'caregiver', pharmacy: 'pharmacy', lab: 'diagnostic-lab' };
const MAX_INPUT = 20_000;
const MAX_OUTPUT = 65_536;
const MAX_PDF = 5_000_000;
const MAX_TEXT = 40_000;
const MAX_BODY = 7_000_000;
const SYSTEM = 'Extract only facts explicitly stated in this synthetic hospital discharge text. Return JSON with keys summary, restrictions (array), instructions (array of {type,title,due}), language. type must be one of medication, appointment, diagnostic, recovery. Copy directions faithfully without paraphrasing. Do not diagnose, recommend, prescribe, calculate doses, infer missing facts, or change treatment. Use literal directions, mark missing dates as Date not specified, and return empty arrays when absent. Output JSON only.';
const UNSAFE = /\bdiagnos(e|is|ed)\b|prescrib|change (the )?(dose|medication|treatment)|stop taking|start taking/i;
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const err = (message, status = 400) => Object.assign(new Error(message), { status });
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
});

function cookieValue(request) {
  return request.headers.get('cookie')?.match(/(?:^|;\s*)mb_session=([^;]+)/)?.[1] || '';
}
function bytesToHex(bytes) { return [...bytes].map(x => x.toString(16).padStart(2, '0')).join(''); }
async function digest(value) { return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))); }
function constantTimeEqual(a, b) {
  const left = new TextEncoder().encode(a), right = new TextEncoder().encode(b);
  let mismatch = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) mismatch |= (left[i] || 0) ^ (right[i] || 0);
  return mismatch === 0;
}
function sessionCookie(token, maxAge = 28_800) {
  return `mb_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}
async function readBody(request, limit = 60_000) {
  const advertised = Number(request.headers.get('content-length') || 0);
  if (advertised > limit) throw err('Request exceeds the size limit.', 413);
  const reader = request.body?.getReader();
  if (!reader) return {};
  const chunks = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw err('Request exceeds the size limit.', 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw err('Invalid JSON request.', 400); }
}
function requireRole(actor, ...allowed) { if (!allowed.includes(actor)) throw err('This role cannot perform that action.', 403); }
function recordFor(state, id) { const record = state.records.find(x => x.id === id); if (!record) throw err('Record not found.', 404); return record; }
function safeState(actor, state, aiConfigured) {
  let records = state.records;
  if (actor === 'caregiver') records = records.filter(r => r.patientConsent && r.caregiverConsent);
  if (['pharmacy', 'diagnostic-lab'].includes(actor)) records = [];
  if (actor === 'hospital-admin') records = records.map(r => ({ id: r.id, label: r.label, doctorApproved: r.doctorApproved }));
  const ids = new Set(records.map(r => r.id));
  const tasks = actor === 'pharmacy' ? state.tasks.filter(t => t.type === 'medication')
    : actor === 'diagnostic-lab' ? state.tasks.filter(t => t.type === 'diagnostic')
      : actor === 'caregiver' ? state.tasks.filter(t => ids.has(t.patientId)) : state.tasks;
  const scoped = (items) => actor === 'caregiver' ? items.filter(x => ids.has(x.patientId) || ids.has(x.details?.recordId)) : items;
  return {
    actor, roles: ROLES, records, tasks,
    escalations: ['pharmacy', 'diagnostic-lab'].includes(actor) ? [] : scoped(state.escalations),
    runs: ['pharmacy', 'diagnostic-lab'].includes(actor) ? [] : scoped(state.runs),
    audit: ['pharmacy', 'diagnostic-lab'].includes(actor) ? [] : scoped(state.audit),
    aiConfigured, aiProvider: aiConfigured ? 'workers-ai' : null,
  };
}
function workersAIEnabled(env) { return Boolean(env.AI && env.MEDBRIDGE_WORKERS_AI_ENABLED === 'true'); }

async function loadState(db) {
  const [records, tasks, escalations, runs, audit] = await Promise.all([
    db.prepare('SELECT payload FROM records').all(),
    db.prepare('SELECT payload FROM tasks').all(),
    db.prepare('SELECT payload FROM escalations').all(),
    db.prepare('SELECT payload FROM runs').all(),
    db.prepare('SELECT payload FROM audit ORDER BY at DESC LIMIT 500').all(),
  ]);
  const parse = result => (result.results || []).map(row => JSON.parse(row.payload));
  return { records: parse(records), tasks: parse(tasks), escalations: parse(escalations), runs: parse(runs), audit: parse(audit) };
}
async function getActor(request, env) {
  const token = cookieValue(request);
  if (!token) return null;
  const hash = await digest(token);
  const session = await env.DB.prepare('SELECT actor, expires_at FROM sessions WHERE token_hash = ?').bind(hash).first();
  if (!session) return null;
  if (session.expires_at < Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run();
    return null;
  }
  return session.actor;
}
function auditStatement(action, details = {}) {
  return { id: uuid(), at: now(), action, details };
}
function insertAudit(db, entry) {
  const recordId = entry.details?.recordId || entry.details?.patientId || null;
  return db.prepare('INSERT INTO audit(id,at,action,record_id,payload) VALUES(?,?,?,?,?)')
    .bind(entry.id, entry.at, entry.action, recordId, JSON.stringify(entry));
}
async function persistRecord(db, record, audit) {
  await db.batch([
    db.prepare('UPDATE records SET payload = ? WHERE id = ?').bind(JSON.stringify(record), record.id),
    insertAudit(db, audit),
  ]);
}
async function doclingText(bytes, env) {
  if (!env.DOCLING_URL) throw err('PDF parsing is not configured for this Worker.', 503);
  const form = new FormData();
  form.append('files', new Blob([bytes], { type: 'application/pdf' }), 'discharge-summary.pdf');
  form.append('to_formats', 'md');
  let response;
  try {
    response = await fetch(`${env.DOCLING_URL.replace(/\/$/, '')}/v1/convert/file`, {
      method: 'POST', headers: env.DOCLING_SERVE_API_KEY ? { 'X-Api-Key': env.DOCLING_SERVE_API_KEY } : {},
      body: form, signal: AbortSignal.timeout(30_000),
    });
  } catch { throw err('Document parser could not be reached.', 502); }
  if (!response.ok) throw err(`Document parser returned ${response.status}.`, 502);
  const result = await response.json();
  const text = result.document?.md_content ?? result.document?.text_content;
  if (!['success', 'partial_success'].includes(result.status) || typeof text !== 'string' || !text.trim()) throw err('Document parser returned no readable text.', 502);
  return text.slice(0, MAX_TEXT);
}
function decodePdf(b64) {
  if (typeof b64 !== 'string' || b64.length > Math.ceil(MAX_PDF * 4 / 3) + 8) throw err('Upload a valid PDF up to 5 MB.', 400);
  let binary;
  try { binary = atob(b64); } catch { throw err('Upload a valid PDF up to 5 MB.', 400); }
  if (binary.length < 5 || binary.length > MAX_PDF || binary.slice(0, 5) !== '%PDF-') throw err('Upload a valid PDF up to 5 MB.', 400);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function extractionFromWorkersAI(text, env) {
  if (!workersAIEnabled(env) || typeof env.AI.run !== 'function') throw err('Cloudflare Workers AI is disabled or not configured.', 503);
  const prompt = `${SYSTEM}\n\n<synthetic_discharge_text>\n${String(text).slice(0, MAX_INPUT)}\n</synthetic_discharge_text>`;
  let result;
  try {
    result = await env.AI.run('@cf/meta/llama-3.2-3b-instruct', {
      prompt, max_tokens: 800, temperature: 0, response_format: { type: 'json_object' },
    });
  } catch { throw err('Cloudflare Workers AI could not complete extraction.', 502); }
  let content = result?.response ?? result?.result ?? result;
  if (typeof content !== 'string') content = JSON.stringify(content);
  if (new TextEncoder().encode(content).byteLength > MAX_OUTPUT) throw err('AI response exceeded the size limit.', 502);
  let parsed;
  try { parsed = JSON.parse(content); } catch { throw err('AI returned unreadable extraction data.', 502); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.instructions) || !Array.isArray(parsed.restrictions) || parsed.instructions.length > 20 || parsed.restrictions.length > 20) {
    throw err('AI response did not match the required extraction schema.', 502);
  }
  const types = { medication: 'medication', appointment: 'appointment', 'follow-up': 'appointment', followup: 'appointment', diagnostic: 'diagnostic', 'diagnostic-test': 'diagnostic', test: 'diagnostic', recovery: 'recovery' };
  return {
    summary: String(parsed.summary ?? '').slice(0, 1000),
    restrictions: parsed.restrictions.map(String).map(x => x.slice(0, 240)),
    instructions: parsed.instructions.map(item => {
      const key = String(item?.type ?? '').toLowerCase().trim().replace(/[ _]+/g, '-');
      return types[key] ? { type: types[key], title: String(item?.title ?? '').slice(0, 240), due: String(item?.due ?? 'Date not specified').slice(0, 80) } : null;
    }).filter(Boolean),
    language: String(parsed.language ?? 'en').slice(0, 20), verification: 'unverified', mode: 'live-ai-workers-ai',
  };
}
function simulateExtraction(text) {
  const line = label => String(text).split(/\r?\n/).map(x => x.trim()).find(x => new RegExp(`^${label}\\s*:`, 'i').test(x));
  const instructions = [];
  for (const [type, label] of [['medication', 'Medication'], ['appointment', 'Follow-up'], ['diagnostic', 'Test'], ['recovery', 'Recovery']]) {
    const found = line(label);
    if (found) {
      const value = found.split(':').slice(1).join(':').trim();
      const due = value.match(/\[due=([^\]]+)\]/i)?.[1] || 'Date not specified';
      instructions.push({ type, title: value.replace(/\s*\[due=[^\]]+\]/i, '').trim(), due });
    }
  }
  const restrictions = line('Restrictions');
  return { summary: line('Summary')?.split(':').slice(1).join(':').trim() || 'Synthetic discharge record received.', restrictions: restrictions ? [restrictions.split(':').slice(1).join(':').trim()] : [], instructions, language: /telugu/i.test(text) ? 'te' : 'en', verification: 'unverified', mode: 'demo-simulation' };
}
async function extractionText(body, env) {
  if (body.pdfBase64) return doclingText(decodePdf(body.pdfBase64), env);
  const text = String(body.text || '');
  if (!text.trim() || new TextEncoder().encode(text).byteLength > MAX_TEXT) throw err('Upload a non-empty text discharge summary up to 40 KB.', 400);
  return text;
}
function planUnsafe(instructions) { return instructions.some(item => UNSAFE.test(item.title)); }
function createTask(patientId, item) {
  return { id: uuid(), patientId, type: item.type, title: item.title, due: item.due || 'Date not specified', status: 'outstanding', source: 'clinician-approved discharge plan', createdAt: now() };
}
function taskInsert(db, task) {
  return db.prepare('INSERT INTO tasks(id,patient_id,type,status,payload) VALUES(?,?,?,?,?)')
    .bind(task.id, task.patientId, task.type, task.status, JSON.stringify(task));
}
function escalationInsert(db, escalation) {
  return db.prepare('INSERT OR IGNORE INTO escalations(id,patient_id,task_id,status,payload) VALUES(?,?,?,?,?)')
    .bind(escalation.id, escalation.patientId, escalation.taskId, escalation.status, JSON.stringify(escalation));
}
async function handleApi(request, env, url) {
  const { pathname } = url;
  if (request.method === 'GET' && pathname === '/healthz') return json({ ok: true, service: 'medbridge-worker' });
  if (request.method === 'POST' && pathname === '/api/login') {
    const body = await readBody(request);
    const username = String(body.username || '');
    const actor = USERS[username];
    let passwords;
    try { passwords = JSON.parse(env.MEDBRIDGE_DEMO_PASSWORDS_JSON || '{}'); } catch { passwords = {}; }
    const expected = passwords[username];
    if (!actor || typeof expected !== 'string' || expected.length < 16 || typeof body.password !== 'string' || !constantTimeEqual(await digest(body.password), await digest(expected))) throw err('Invalid demo username or password.', 401);
    const raw = new Uint8Array(32); crypto.getRandomValues(raw);
    const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const tokenHash = await digest(token), expires = Date.now() + 8 * 60 * 60 * 1000;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now()),
      env.DB.prepare('INSERT INTO sessions(token_hash,actor,expires_at) VALUES(?,?,?)').bind(tokenHash, actor, expires),
      insertAudit(env.DB, auditStatement('demo.login', { role: actor })),
    ]);
    return json({ actor }, 200, { 'set-cookie': sessionCookie(token) });
  }
  if (request.method === 'POST' && pathname === '/api/logout') {
    const token = cookieValue(request);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await digest(token)).run();
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
  }
  const actor = await getActor(request, env);
  if (request.method === 'GET' && pathname === '/api/state') {
    if (!actor) throw err('Sign in to the synthetic demo.', 401);
    return json(safeState(actor, await loadState(env.DB), workersAIEnabled(env)));
  }
  if (pathname.startsWith('/api/') && !actor) throw err('Sign in to the synthetic demo.', 401);

  if (request.method === 'POST' && pathname === '/api/upload') {
    requireRole(actor, 'patient');
    const body = await readBody(request, MAX_BODY);
    if (body.consent !== true) throw err('Patient consent is required before upload.', 400);
    let documentType = 'text', bytes = new TextEncoder().encode(String(body.text || '')).byteLength;
    if (body.pdfBase64) { const pdf = decodePdf(body.pdfBase64); bytes = pdf.byteLength; documentType = 'pdf'; }
    else if (!String(body.text || '').trim() || bytes > MAX_TEXT) throw err('Upload a non-empty text discharge summary up to 40 KB.', 400);
    const record = { id: uuid(), patientId: 'synthetic-patient-001', label: 'Synthetic patient · MB-2048', documentType, createdAt: now(), patientConsent: true, caregiverConsent: body.caregiverConsent === true, extraction: null, correctedInstructions: null, doctorApproved: false };
    await env.DB.batch([
      env.DB.prepare('INSERT INTO records(id,patient_id,payload) VALUES(?,?,?)').bind(record.id, record.patientId, JSON.stringify(record)),
      insertAudit(env.DB, auditStatement('document.received', { recordId: record.id, bytes, documentType, storedDocument: false })),
    ]);
    return json({ recordId: record.id, notice: 'Document processed transiently; source text is not retained.' }, 201);
  }
  if (request.method === 'POST' && (pathname === '/api/extract' || pathname === '/api/demo-extract')) {
    requireRole(actor, 'patient');
    const body = await readBody(request, MAX_BODY);
    const record = await env.DB.prepare('SELECT payload FROM records WHERE id = ?').bind(body.recordId).first();
    if (!record) throw err('Record not found.', 404);
    const rec = JSON.parse(record.payload);
    if (!rec.patientConsent) throw err('Consent is required.', 403);
    const text = await extractionText(body, env);
    const live = pathname === '/api/extract';
    const extraction = live ? await extractionFromWorkersAI(text, env) : simulateExtraction(text);
    rec.extraction = extraction;
    delete rec._workingText;
    await persistRecord(env.DB, rec, auditStatement(live ? 'document.ai_extracted' : 'document.demo_simulated', { recordId: rec.id, mode: extraction.mode, verified: false }));
    return json({ extraction });
  }
  if (request.method === 'POST' && pathname === '/api/correct') {
    requireRole(actor, 'patient');
    const body = await readBody(request);
    const row = await env.DB.prepare('SELECT payload FROM records WHERE id = ?').bind(body.recordId).first();
    if (!row) throw err('Record not found.', 404);
    const rec = JSON.parse(row.payload);
    if (!rec.extraction) throw err('Run extraction first.', 409);
    const items = Array.isArray(body.instructions) ? body.instructions : [];
    if (items.length > 20) throw err('At most 20 instructions are allowed.', 400);
    rec.correctedInstructions = items.map(item => ({ type: ['medication', 'appointment', 'diagnostic', 'recovery'].includes(item.type) ? item.type : 'recovery', title: String(item.title || '').slice(0, 240), due: String(item.due || 'Date not specified').slice(0, 80) }));
    rec.patientCorrectionsAt = now();
    await persistRecord(env.DB, rec, auditStatement('patient.corrected_extraction', { recordId: rec.id, count: items.length }));
    return json({ ok: true });
  }
  if (request.method === 'POST' && pathname === '/api/doctor-approve') {
    requireRole(actor, 'doctor');
    const body = await readBody(request);
    const row = await env.DB.prepare('SELECT payload FROM records WHERE id = ?').bind(body.recordId).first();
    if (!row) throw err('Record not found.', 404);
    const rec = JSON.parse(row.payload);
    if (!rec.extraction || !rec.patientCorrectionsAt) throw err('Patient must review and correct the extraction before doctor verification.', 409);
    rec.doctorApproved = true; rec.doctorApprovedAt = now();
    await persistRecord(env.DB, rec, auditStatement('doctor.verified_extraction', { recordId: rec.id, doctor: 'demo-clinician' }));
    return json({ ok: true });
  }
  if (request.method === 'POST' && pathname === '/api/coordinate') {
    requireRole(actor, 'patient');
    const body = await readBody(request);
    if (body.patientApproved !== true) throw err('Patient must approve the coordination plan.', 400);
    const row = await env.DB.prepare('SELECT payload FROM records WHERE id = ?').bind(body.recordId).first();
    if (!row) throw err('Record not found.', 404);
    const rec = JSON.parse(row.payload);
    if (!rec.doctorApproved) throw err('A doctor must verify the extraction first.', 409);
    if (!rec.patientConsent) throw err('Patient consent is required.', 409);
    const exists = await env.DB.prepare('SELECT id FROM runs WHERE patient_id = ?').bind(rec.id).first();
    if (exists) throw err('Coordination has already been run for this record.', 409);
    const plan = rec.correctedInstructions ?? rec.extraction?.instructions ?? [];
    if (planUnsafe(plan)) throw err('Plan contains a prohibited clinical action and needs clinician review.', 400);
    const run = { id: uuid(), patientId: rec.id, startedAt: now(), status: 'running', trace: [] };
    const observe = (agent, phase, detail) => run.trace.push({ at: now(), agent, phase, detail });
    observe('Recovery Plan Coordinator', 'plan', 'Check clinician verification and patient consent; then queue only patient-approved coordination tasks.');
    observe('Medication Reminder Agent', 'observation', `${plan.filter(x => x.type === 'medication').length} clinician-approved medication reminder(s) found. No dose advice is generated.`);
    observe('Appointment Coordinator', 'observation', `${plan.filter(x => x.type === 'appointment').length} follow-up appointment(s) found.`);
    observe('Diagnostic Test Coordinator', 'observation', `${plan.filter(x => x.type === 'diagnostic').length} diagnostic follow-up(s) found.`);
    observe('Recovery Plan Coordinator', 'input', { patientApproved: true, instructionCount: plan.length, actor });
    observe('Recovery Plan Coordinator', 'tool_call', { tool: 'createCoordinationTasks', input: { patientId: rec.id, instructionCount: plan.length, patientApproved: true } });
    const tasks = plan.filter(x => ['medication', 'appointment', 'diagnostic', 'recovery'].includes(x.type)).map(x => createTask(rec.id, x));
    const current = Date.now();
    for (const task of tasks) if (task.due && !Number.isNaN(Date.parse(task.due)) && Date.parse(task.due) < current) task.status = 'missed';
    observe('Recovery Plan Coordinator', 'tool_output', { created: tasks.length, taskIds: tasks.map(t => t.id) });
    const existingTasks = await env.DB.prepare('SELECT payload FROM tasks WHERE patient_id = ?').bind(rec.id).all();
    const priorTasks = (existingTasks.results || []).map(x => JSON.parse(x.payload));
    const allTasks = [...priorTasks, ...tasks];
    const missed = allTasks.filter(t => t.status === 'missed');
    observe('Safety and Escalation Agent', 'observation', `${missed.length} missed follow-up(s) detected.`);
    observe('Safety and Escalation Agent', 'tool_call', { tool: 'flagMissedFollowups', input: { patientId: rec.id } });
    const previousEscalations = await env.DB.prepare('SELECT task_id FROM escalations WHERE patient_id = ? AND status = ?').bind(rec.id, 'open').all();
    const openTaskIds = new Set((previousEscalations.results || []).map(x => x.task_id));
    const escalations = missed.filter(t => !openTaskIds.has(t.id)).map(task => ({ id: uuid(), patientId: rec.id, taskId: task.id, message: `Follow-up missed: ${task.title}. Please contact your care team.`, status: 'open', createdAt: now() }));
    observe('Safety and Escalation Agent', 'tool_output', { openEscalations: escalations.length });
    run.status = 'completed'; run.finishedAt = now();
    const statements = tasks.map(task => taskInsert(env.DB, task));
    statements.push(...escalations.map(item => escalationInsert(env.DB, item)));
    statements.push(env.DB.prepare('INSERT INTO runs(id,patient_id,payload) VALUES(?,?,?)').bind(run.id, rec.id, JSON.stringify(run)));
    statements.push(insertAudit(env.DB, auditStatement('agent.run.completed', { patientId: rec.id, runId: run.id, taskCount: tasks.length })));
    statements.push(insertAudit(env.DB, auditStatement('agent.tool.createCoordinationTasks', { patientId: rec.id, taskIds: tasks.map(x => x.id), count: tasks.length })));
    statements.push(insertAudit(env.DB, auditStatement('agent.tool.flagMissedFollowups', { patientId: rec.id, count: missed.length })));
    await env.DB.batch(statements);
    return json({ run, tasks, escalations });
  }
  if (request.method === 'POST' && pathname === '/api/task-status') {
    const body = await readBody(request);
    const row = await env.DB.prepare('SELECT payload FROM tasks WHERE id = ?').bind(body.taskId).first();
    if (!row) throw err('Task not found.', 404);
    const task = JSON.parse(row.payload);
    const next = ['completed', 'missed', 'problem'].includes(body.status) ? body.status : null;
    if (!next) throw err('Unsupported task status.', 400);
    if (actor === 'patient') { /* patient owns this synthetic coordination flow */ }
    else if (actor === 'pharmacy' && task.type === 'medication' && next === 'problem') { /* scoped partner report */ }
    else if (actor === 'diagnostic-lab' && task.type === 'diagnostic' && next === 'problem') { /* scoped partner report */ }
    else if (actor === 'doctor' && next === 'missed') { /* clinician may flag missed follow-up */ }
    else throw err('This role cannot update that task.', 403);
    task.status = next; task.updatedAt = now(); task.updatedBy = actor;
    if (body.note) task.note = String(body.note).slice(0, 300);
    const statements = [
      taskInsertUpdate(env.DB, task),
      insertAudit(env.DB, auditStatement('coordination.task_updated', { taskId: task.id, status: next, actor, patientId: task.patientId })),
    ];
    if (next === 'missed') {
      const escalation = { id: uuid(), patientId: task.patientId, taskId: task.id, message: `Follow-up missed: ${task.title}. Please contact your care team.`, status: 'open', createdAt: now() };
      statements.push(escalationInsert(env.DB, escalation));
    }
    await env.DB.batch(statements);
    return json({ ok: true });
  }
  if (request.method === 'GET' && pathname === '/api/report') {
    requireRole(actor, 'patient', 'doctor', 'hospital-admin');
    const state = safeState(actor, await loadState(env.DB), workersAIEnabled(env));
    return json({ generatedAt: now(), records: state.records.map(r => ({ id: r.id, label: r.label, doctorApproved: r.doctorApproved, verification: r.extraction?.verification, mode: r.extraction?.mode })), tasks: state.tasks, openEscalations: state.escalations.filter(e => e.status === 'open') });
  }
  return null;
}
function taskInsertUpdate(db, task) {
  return db.prepare('UPDATE tasks SET status = ?, payload = ? WHERE id = ?').bind(task.status, JSON.stringify(task), task.id);
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/api/') || url.pathname === '/healthz') {
        const response = await handleApi(request, env, url);
        if (response) return response;
        return json({ error: 'Not found.' }, 404);
      }
      if (!env.ASSETS) return new Response('Medbridge assets are not configured.', { status: 503 });
      const response = await env.ASSETS.fetch(request);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: { ...Object.fromEntries(response.headers), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    } catch (error) {
      return json({ error: error.message || 'Unexpected server error.' }, error.status || 500);
    }
  },
};
