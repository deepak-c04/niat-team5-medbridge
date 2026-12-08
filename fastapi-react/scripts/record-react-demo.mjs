import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const frontend = resolve(here, '..');
const root = resolve(frontend, '..');
const output = resolve(process.env.MEDBRIDGE_RECORD_PATH || join(root, 'demo-walkthrough-fastapi-react.mp4'));
const chrome = process.env.MEDBRIDGE_BROWSER_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chrome)) throw new Error('Set MEDBRIDGE_BROWSER_PATH to an installed Chrome/Chromium executable.');

async function freePort() {
  const server = createServer();
  await new Promise((resolveListen, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  await new Promise(resolveClose => server.close(resolveClose));
  return port;
}
const [webPort, nodePort] = await Promise.all([freePort(), freePort()]);
const temp = mkdtempSync(join(tmpdir(), 'medbridge-fastapi-demo-'));
const videoDir = join(temp, 'recording');
mkdirSync(videoDir);
const dbFile = join(temp, 'medbridge.sqlite');
const env = { ...process.env, PYTHONPATH: frontend, MEDBRIDGE_NODE_PORT: String(nodePort), MEDBRIDGE_DATA_FILE: dbFile, MEDBRIDGE_AI_PROVIDER: 'demo-simulation' };
for (const key of ['OPENAI_API_KEY','OPENAI_BASE_URL','GEMINI_API_KEY','DATABASE_URL','VERCEL_OIDC_TOKEN']) delete env[key];
const server = spawn('python3', ['-m','uvicorn','app:app','--host','127.0.0.1','--port',String(webPort),'--log-level','warning'], { cwd: root, env, stdio: ['ignore','pipe','pipe'] });
const credentials = {};
const serverLines = [];
const collect = stream => {
  const reader = readline.createInterface({ input: stream });
  reader.on('line', line => {
    serverLines.push(line);
    const found = line.match(/Ephemeral demo logins for this run: (.+)$/);
    if (found) for (const [,user,password] of found[1].matchAll(/(meera|dr-lee|caregiver)=([^\s]+)/g)) credentials[user] = password;
  });
};
collect(server.stdout); collect(server.stderr);
let browser, context, page, video;
const pageErrors = [];
const base = `http://127.0.0.1:${webPort}`;
const pause = ms => page.waitForTimeout(ms);
const caption = message => page.evaluate(text => {
  let node = document.getElementById('demo-caption');
  if (!node) {
    node = document.createElement('div'); node.id = 'demo-caption';
    Object.assign(node.style, { position:'fixed', left:'24px', bottom:'22px', zIndex:'999999', maxWidth:'760px', padding:'12px 17px', borderRadius:'10px', background:'rgba(15,39,34,.94)', color:'#fff', font:'600 14px system-ui', letterSpacing:'.15px', boxShadow:'0 8px 30px rgba(0,0,0,.18)' });
    document.body.append(node);
  }
  node.textContent = text;
}, message);
const step = async (message, ms=7000) => { await caption(message); await pause(ms); };
async function waitForReady() {
  const until = Date.now() + 20_000;
  while (Date.now() < until) {
    if (server.exitCode !== null) throw new Error('FastAPI stopped before startup.');
    try {
      const r = await fetch(`${base}/api/health`);
      const data = await r.json();
      if (r.ok && data.workflowBackendReady) return;
    } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('FastAPI/Node readiness timed out.');
}
async function signIn(username) {
  await page.locator('select').first().selectOption(username);
  await page.locator('input[autocomplete="current-password"]').fill(credentials[username]);
  await page.getByRole('button', { name:/Sign in/ }).click();
  await page.getByRole('button', { name:/Sign out/ }).waitFor({ state:'visible' });
}
try {
  await waitForReady();
  const untilCredentials = Date.now() + 3000;
  while (Date.now() < untilCredentials && !credentials.caregiver) await new Promise(r=>setTimeout(r,50));
  if (!credentials.meera || !credentials['dr-lee'] || !credentials.caregiver) throw new Error('Synthetic demo identities were not initialized.');
  browser = await chromium.launch({ headless:true, executablePath:chrome, args:['--no-sandbox'] });
  context = await browser.newContext({ viewport:{width:1440,height:900}, deviceScaleFactor:1, recordVideo:{dir:videoDir, size:{width:1440,height:900}} });
  page = await context.newPage(); video = page.video();
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(base, { waitUntil:'networkidle' });
  await step('MEDBRIDGE · REACT + FASTAPI LOCAL DEMO — synthetic records only; deterministic extraction.', 10_000);
  await signIn('meera');
  await page.getByRole('heading', { name:'Your next steps, in one place.' }).waitFor();
  await step('PATIENT WORKFLOW — server-authenticated patient identity; no real patient data.', 11_000);
  await page.locator('input[type=checkbox]').nth(0).check();
  await page.locator('input[type=checkbox]').nth(1).check();
  await step('CONSENT — synthetic summary consent and separate caregiver-sharing consent.', 13_000);
  await page.getByRole('button', { name:/Use synthetic summary/ }).click();
  await page.getByText(/Review before analysis/).waitFor();
  await step('UPLOAD — bundled fictional discharge fixture; source text is processed transiently.', 12_000);
  await page.getByRole('button', { name:/Run demo simulation/ }).click();
  await page.getByRole('heading', { name:'Review extracted instructions' }).waitFor();
  await step('EXTRACTION — deterministic demo simulation, explicitly not live AI; result stays UNVERIFIED.', 16_000);
  await page.locator('.instructions').scrollIntoViewIfNeeded();
  await step('REVIEW — medication, follow-up, diagnostic and recovery candidates with source-line provenance.', 10_000);
  const followup = page.locator('input[aria-label="Instruction"]').nth(1);
  await followup.fill('contact the clinic to arrange a review');
  await page.getByRole('button', { name:/Save patient review/ }).click();
  await page.getByText(/CLINICIAN REVIEW REQUIRED/).waitFor();
  await step('PATIENT CORRECTION — edited field creates a clinician review gate; coordination remains blocked.', 13_000);
  await page.getByTitle('Sign out').click();
  await page.getByText(/SYNTHETIC DEMO · LOCAL APP/).waitFor();
  await signIn('dr-lee');
  await page.locator('.resolution select').waitFor();
  await page.locator('.source-details summary').click();
  await step('DOCTOR REVIEW — compare the synthetic source and choose an explicit resolution for the edited field.', 17_000);
  await page.locator('.resolution select').selectOption('verify');
  await page.getByRole('button', { name:/Verify this plan/ }).click();
  await page.getByText(/DOCTOR VERIFIED/).waitFor();
  await page.getByText(/Clinician review complete/).waitFor();
  await step('VERIFICATION — clinician verification is separate from patient coordination approval.', 12_000);
  await page.getByTitle('Sign out').click();
  await signIn('meera');
  await page.getByRole('button', { name:/Approve coordination/ }).waitFor();
  await step('PATIENT GATE — the verified plan still waits for the patient to approve coordination.', 12_000);
  await page.getByRole('button', { name:/Approve coordination/ }).click();
  await page.getByText(/Coordination checklist/).waitFor();
  await step('COORDINATION — approved local tools create tasks; no booking, messaging or external action occurs.', 14_000);
  await page.getByText(/Agent activity trace/).scrollIntoViewIfNeeded();
  await step('TRACE — actual local tool calls, outputs, missed-follow-up observation and persisted run.', 14_000);
  await page.getByText(/Recovery report/).scrollIntoViewIfNeeded();
  await step('REPORT — outstanding, completed and missed task counts plus escalation status.', 13_000);
  await page.getByTitle('Sign out').click();
  await signIn('caregiver');
  await page.getByText(/Support the recovery journey/).waitFor();
  await step('CAREGIVER VIEW — access is limited to the patient-consented synthetic case.', 14_000);
  await page.getByText(/Coordination checklist/).scrollIntoViewIfNeeded();
  await step('END — local workflow complete; hosted inference, external traffic, and deployment are not demonstrated.', 12_000);
  if (pageErrors.length) throw new Error(`Browser page errors: ${pageErrors.length}`);
  await page.close(); page = null;
  await video.saveAs(`${output}.webm`);
  await context.close(); context = null;
  await browser.close(); browser = null;
  const conversion = spawnSync('ffmpeg', ['-y','-v','error','-i',`${output}.webm`,'-an','-c:v','libx264','-preset','medium','-crf','24','-pix_fmt','yuv420p','-r','25','-movflags','+faststart',output], { encoding:'utf8' });
  if (conversion.status !== 0) throw new Error(`FFmpeg conversion failed: ${conversion.stderr.slice(0,500)}`);
  const probe = spawnSync('ffprobe', ['-v','error','-show_entries','format=duration,size:stream=codec_name,width,height,r_frame_rate','-of','json',output], { encoding:'utf8' });
  if (probe.status !== 0) throw new Error('Could not inspect the recorded MP4.');
  const metadata = JSON.parse(probe.stdout), duration = Number(metadata.format.duration);
  if (duration < 180 || duration > 300) throw new Error(`Walkthrough duration ${duration.toFixed(2)}s is outside the 3–5 minute target.`);
  console.log(`Recorded ${output}`);
  console.log(`Duration ${duration.toFixed(2)}s; metadata ${JSON.stringify(metadata)}`);
} catch (error) {
  console.error(`Demo capture failed: ${error.message}`);
  const safeLogs = serverLines.filter(line=>!/Ephemeral demo logins for this run/.test(line)).filter(line=>/ERROR|Traceback|Application startup failed/.test(line));
  for (const line of safeLogs.slice(-6)) console.error(line.slice(0,300));
  process.exitCode = 1;
} finally {
  if (context) await context.close().catch(()=>{});
  if (browser) await browser.close().catch(()=>{});
  if (server.exitCode === null) {
    server.kill('SIGTERM');
    await Promise.race([new Promise(resolveDone=>server.once('exit',resolveDone)),new Promise(resolveDone=>setTimeout(resolveDone,7000))]);
    if (server.exitCode === null) server.kill('SIGKILL');
  }
  rmSync(temp,{recursive:true,force:true});
  if (existsSync(`${output}.webm`)) rmSync(`${output}.webm`);
}
