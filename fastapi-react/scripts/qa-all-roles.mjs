import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { chromium } from 'playwright';

const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const frontend = resolve(scriptDir, '..');
const root = resolve(frontend, '..');
async function freePort() {
  const server = createServer();
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

const [webPort, nodePort] = await Promise.all([freePort(), freePort()]);
const tempDir = mkdtempSync(join(tmpdir(), 'medbridge-role-qa-'));
const env = { ...process.env, PYTHONPATH: frontend, MEDBRIDGE_NODE_PORT: String(nodePort), MEDBRIDGE_DATA_FILE: join(tempDir, 'qa.sqlite'), MEDBRIDGE_AI_PROVIDER: 'demo-simulation' };
for (const key of ['OPENAI_API_KEY','OPENAI_BASE_URL','GEMINI_API_KEY','DATABASE_URL','VERCEL_OIDC_TOKEN']) delete env[key];
const server = spawn('python3', ['-m','uvicorn','app:app','--host','127.0.0.1','--port',String(webPort),'--log-level','warning'], { cwd:root, env, stdio:['ignore','pipe','pipe'] });
const credentials = {}, serverLines = [];
for (const stream of [server.stdout,server.stderr]) readline.createInterface({input:stream}).on('line', line => {
  serverLines.push(line);
  const match = line.match(/Ephemeral demo logins for this run: (.+)$/);
  if (match) for (const [,username,password] of match[1].matchAll(/(meera|dr-lee|admin|caregiver|pharmacy|lab)=([^\s]+)/g)) credentials[username]=password;
});

let browser;
const base = `http://127.0.0.1:${webPort}`;
const roles = [
  { username:'meera', actor:'patient', heading:'Your next steps, in one place.', report:200 },
  { username:'dr-lee', actor:'doctor', heading:'Review the recovery plan.', report:200 },
  { username:'admin', actor:'hospital-admin', heading:'Coordination overview.', report:200 },
  { username:'caregiver', actor:'caregiver', heading:'Support the recovery journey.', report:403 },
  { username:'pharmacy', actor:'pharmacy', heading:'Coordination overview.', report:403 },
  { username:'lab', actor:'diagnostic-lab', heading:'Coordination overview.', report:403 },
];

try {
  const until = Date.now()+20_000;
  while (Date.now()<until) {
    if (server.exitCode!==null) throw new Error('FastAPI/Node process exited before startup.');
    try { const response=await fetch(`${base}/api/health`); if (response.ok && (await response.json()).workflowBackendReady) break; } catch {}
    await new Promise(done=>setTimeout(done,100));
  }
  if (!['meera','dr-lee','admin','caregiver','pharmacy','lab'].every(u=>credentials[u])) throw new Error('Six ephemeral demo credentials were not initialized.');
  browser=await chromium.launch({headless:true,executablePath:process.env.MEDBRIDGE_BROWSER_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-sandbox']});
  const page=await browser.newPage({viewport:{width:1360,height:900}});
  const pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message));
  await page.goto(base,{waitUntil:'networkidle'});
  async function signIn(username) {
    await page.locator('select').first().selectOption(username);
    await page.locator('input[autocomplete="current-password"]').fill(credentials[username]);
    await page.getByRole('button',{name:/Sign in/}).click();
    await page.locator('.role-pill').waitFor({state:'visible'});
  }
  async function signOut() {
    await page.getByTitle('Sign out').click();
    await page.getByText(/SYNTHETIC DEMO · LOCAL APP/).waitFor({state:'visible'});
    const response=await page.evaluate(async()=>fetch('/api/state').then(r=>r.status));
    assert.equal(response,401,'logout must invalidate the server session');
  }
  async function assertRole(role) {
    await signIn(role.username);
    assert.equal((await page.locator('.role-pill').innerText()).trim(),role.actor==='patient'?'Meera':role.actor==='doctor'?'Dr. Lee':role.actor==='caregiver'?'Caregiver':role.actor==='hospital-admin'?'Hospital admin':role.actor==='pharmacy'?'Pharmacy':'Diagnostic lab');
    await page.getByRole('heading',{name:role.heading}).waitFor({state:'visible'});
    assert.equal(new URL(page.url()).pathname,'/','role changes stay on the single-page route');
    const state=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
    assert.equal(state.actor,role.actor);
    assert.equal(state.records.length,role.actor==='pharmacy'||role.actor==='diagnostic-lab'?0:1);
    assert.equal((await page.evaluate(async()=>fetch('/api/report').then(r=>r.status))),role.report);
    if (role.actor==='hospital-admin') {
      assert.deepEqual(Object.keys(state.records[0]).sort(),['doctorApproved','id','label']);
      assert.equal(state.tasks.length,4);
      assert.equal(await page.getByText('Recovery report').count(),0,'admin React view does not render the report panel');
    }
    if (role.actor==='patient'||role.actor==='doctor') {
      assert.equal(state.tasks.length,4);
      await page.getByText('Recovery report').waitFor({state:'visible'});
    }
    if (role.actor==='caregiver') {
      assert.equal(state.tasks.length,4);
      assert.equal(await page.getByText('Recovery report').count(),0,'caregiver is read-only and has no report panel');
    }
    if (role.actor==='pharmacy') {
      assert.ok(state.tasks.length>0&&state.tasks.every(task=>task.type==='medication'));
      assert.ok(state.runs.length===0&&state.escalations.length===0);
      assert.equal(await page.getByRole('button',{name:'Report logistics issue'}).count(),state.tasks.filter(task=>task.status==='outstanding').length,'pharmacy can report problems only on outstanding medication tasks');
      assert.equal(await page.getByRole('button',{name:'Complete'}).count(),0,'pharmacy cannot mark tasks complete in the UI');
      await page.getByRole('button',{name:'Report logistics issue'}).first().click();
      await page.getByText(/Logistics issue sent for human follow-up/).waitFor();
      const denied=await page.evaluate(async taskId=>fetch('/api/task-status',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({taskId,status:'completed'})}).then(r=>r.status),state.tasks[0].id);
      assert.equal(denied,403,'pharmacy cannot complete tasks from its read-only UI/API scope');
    }
    if (role.actor==='diagnostic-lab') {
      assert.ok(state.tasks.length>0&&state.tasks.every(task=>task.type==='diagnostic'));
      assert.ok(state.runs.length===0&&state.escalations.length===0);
      assert.equal(await page.getByRole('button',{name:'Report logistics issue'}).count(),state.tasks.filter(task=>task.status==='outstanding').length,'lab can report problems only on outstanding diagnostic tasks');
      assert.equal(await page.getByRole('button',{name:'Complete'}).count(),0,'lab cannot mark tasks complete in the UI');
      await page.getByRole('button',{name:'Report logistics issue'}).first().click();
      await page.getByText(/Logistics issue sent for human follow-up/).waitFor();
      const denied=await page.evaluate(async taskId=>fetch('/api/task-status',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({taskId,status:'completed'})}).then(r=>r.status),state.tasks[0].id);
      assert.equal(denied,403,'lab cannot complete tasks from its read-only UI/API scope');
    }
    await page.reload({waitUntil:'networkidle'});
    await page.locator('.role-pill').waitFor({state:'visible'});
    assert.equal((await page.locator('.role-pill').innerText()).trim(),role.actor==='patient'?'Meera':role.actor==='doctor'?'Dr. Lee':role.actor==='caregiver'?'Caregiver':role.actor==='hospital-admin'?'Hospital admin':role.actor==='pharmacy'?'Pharmacy':'Diagnostic lab','role session survives refresh');
    await signOut();
    console.log(`PASS ${role.actor}: dashboard, scoped state/report, refresh persistence, logout/401`);
  }

  await signIn('meera');
  await page.getByRole('heading',{name:'Your next steps, in one place.'}).waitFor();
  await page.locator('input[type=checkbox]').nth(0).check();
  await page.locator('input[type=checkbox]').nth(1).check();
  await page.getByRole('button',{name:/Use synthetic summary/}).click();
  await page.getByRole('button',{name:/Run demo simulation/}).click();
  await page.getByRole('heading',{name:'Review extracted instructions'}).waitFor();
  await page.locator('input[aria-label="Instruction"]').nth(1).fill('contact the clinic to arrange a review');
  await page.getByRole('button',{name:/Save patient review/}).click();
  await page.getByText(/CLINICIAN REVIEW REQUIRED/).waitFor();
  await signOut();
  await signIn('dr-lee');
  await page.locator('.resolution select').selectOption('verify');
  await page.getByRole('button',{name:/Verify this plan/}).click();
  await page.getByText(/Clinician review complete/).waitFor();
  await signOut();
  await signIn('meera');
  await page.getByRole('button',{name:/Approve coordination/}).click();
  await page.getByText('Coordination checklist').waitFor({state:'visible'});
  const coordinated=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
  assert.equal(coordinated.tasks.length,4,`patient approval should create four local tasks (received ${coordinated.tasks.length})`);
  assert.equal(await page.locator('.task').count(),4,'patient UI should render all four created task cards');
  assert.equal((await page.locator('.stats div').first().innerText()).replace(/\s+/g,' ').includes('3 Outstanding'),true,'recovery report should show the three outstanding synthetic tasks');
  await signOut();

  for (const role of roles) await assertRole(role);

  await signIn('caregiver');
  const caregiverBefore=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
  assert.equal(caregiverBefore.records.length,1);
  await signOut();
  await signIn('meera');
  const patientBeforeRevoke=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
  assert.equal(patientBeforeRevoke.records[0]?.caregiverConsent,true,'the patient starts this check with caregiver consent granted');
  assert.equal(patientBeforeRevoke.escalations.filter(item=>item.status==='open').length,3,'missed follow-up plus pharmacy and lab problem reports create three human follow-up escalations');
  assert.ok((await page.locator('.stats div').nth(3).innerText()).replace(/\s+/g,' ').includes('2 Needs attention'),'patient report counts active logistics problems');
  const consentAction=page.getByRole('button',{name:/caregiver access/i});
  assert.equal(await consentAction.count(),1,`patient must always have a caregiver grant/revoke control (rendered buttons: ${(await page.locator('button').allTextContents()).join(' | ')})`);
  assert.equal(await consentAction.innerText(),'Revoke caregiver access');
  await consentAction.click();
  await page.getByText(/Caregiver access revoked/).waitFor();
  await signOut();
  await signIn('caregiver');
  const caregiverAfter=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
  assert.equal(caregiverAfter.records.length,0);
  assert.equal(caregiverAfter.tasks.length,0);
  await page.reload({waitUntil:'networkidle'});
  assert.equal((await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()))).records.length,0);
  await signOut();
  if (pageErrors.length) throw new Error(`Browser page errors: ${pageErrors.join('; ')}`);
  console.log('PASS caregiver consent revocation: refreshed caregiver state contains no case or tasks');
  console.log('PASS local-only role QA: 6 roles; single route; no external AI/DB calls');
} catch (error) {
  console.error(`Role QA failed: ${error.message}`);
  for (const line of serverLines.filter(x=>/ERROR|Traceback|startup failed/i.test(x)).slice(-5)) console.error(line.slice(0,300));
  process.exitCode=1;
} finally {
  if (browser) await browser.close().catch(()=>{});
  if (server.exitCode===null) {
    server.kill('SIGTERM');
    await Promise.race([new Promise(done=>server.once('exit',done)),new Promise(done=>setTimeout(done,5000))]);
    if (server.exitCode===null) server.kill('SIGKILL');
  }
  rmSync(tempDir,{recursive:true,force:true});
}
