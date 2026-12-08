import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,scryptSync} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createNeonDatabase} from '../src/vercel-db.js';
import {createHostedExtractor,HOSTED_MODEL,HOSTED_PROVIDER} from '../src/hosted-ai.js';
import {createHostedHandler,hostedLimits} from '../src/hosted-handler.js';
import {USERNAMES} from '../src/auth.js';

function mockDb({quota=true}={}){
  let state={records:[],tasks:[],escalations:[],runs:[],audit:[]},revision=0,aiCalls=0;const sessions=new Map();
  return {async loadState(){return {revision,data:structuredClone(state)};},async saveState(expected,next){if(expected!==revision)throw Object.assign(new Error('conflict'),{status:409});state=structuredClone(next);return ++revision;},async createSession(hash,actor,expiresAt){sessions.set(hash,{actor,expires_at:expiresAt});},async getSession(hash){const s=sessions.get(hash);return s&&new Date(s.expires_at)>new Date()?s:null;},async deleteSession(hash){sessions.delete(hash);},async allowAI(){aiCalls++;return quota;},snapshot:()=>structuredClone(state),aiCount:()=>aiCalls};
}
function passwordHash(password){const salt=randomBytes(16),hash=scryptSync(password,salt,64);return `scrypt$${salt.toString('base64url')}$${hash.toString('hex')}`;}
const demoPasswords=Object.fromEntries(Object.values(USERNAMES).map(u=>[u,`demo-${u}-synthetic-only`]));
const hashes=JSON.stringify(Object.fromEntries(Object.entries(demoPasswords).map(([u,p])=>[u,passwordHash(p)])));
const fixture=await readFile(new URL('../fixtures/synthetic-discharge-summary.txt',import.meta.url),'utf8').then(x=>x.trim());
const env={VERCEL:'1',MEDBRIDGE_DEMO_PASSWORD_HASHES:hashes};
async function request(handler,path,method='GET',body,headers={}){return handler(new Request(`https://medbridge.test${path}`,{method,headers:{...(body?{'content-type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})}));}
async function login(handler,username){const res=await request(handler,'/api/login','POST',{username,password:demoPasswords[username]});assert.equal(res.status,200);assert.match(res.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Path=\/; Max-Age=28800; Secure/);return res.headers.get('set-cookie').split(';')[0];}

test('Neon configuration fails closed before any client or network call',()=>{let called=false;assert.throws(()=>createNeonDatabase({databaseUrl:'',clientFactory:()=>{called=true;}}),/DATABASE_URL/);assert.equal(called,false);assert.equal(hostedLimits.globalPerDay,30);});

test('Neon migration is idempotent and transaction-scoped',async()=>{let transactions=0,statementCount=0;const tag=(strings,...values)=>{statementCount++;return {strings:[...strings],values};};tag.transaction=async statements=>{transactions++;assert.equal(statements.length,7);return [];};const db=createNeonDatabase({databaseUrl:'postgres://synthetic-only',clientFactory:()=>tag});assert.equal(await db.migrate(),1);assert.equal(await db.migrate(),1);assert.equal(transactions,1);assert.equal(statementCount,7);});

test('Neon migration errors abort initialization and revision conflicts do not overwrite newer state',async()=>{const tag=(strings,...values)=>({strings:[...strings],values});tag.transaction=async()=>{throw new Error('transaction rolled back');};const failing=createNeonDatabase({databaseUrl:'postgres://synthetic-only',clientFactory:()=>tag});await assert.rejects(failing.migrate(),/rolled back/);
  const db=mockDb(),first=await db.loadState(),second=await db.loadState();first.data.records.push({id:'one'});await db.saveState(first.revision,first.data);await assert.rejects(db.saveState(second.revision,{records:[{id:'stale'}],tasks:[],escalations:[],runs:[],audit:[]}),e=>e.status===409);assert.deepEqual(db.snapshot().records,[{id:'one'}]);});

test('hosted AI requires Vercel OIDC, pins the free model and NVIDIA, and makes no test network call',async()=>{let called=0,options;const extract=createHostedExtractor({tokenProvider:async()=>'synthetic-test-token',fetchImpl:async()=>{called++;throw new Error('network must not run');},generate:async o=>{options=o;return {text:JSON.stringify({summary:'Synthetic',restrictions:[],instructions:[{type:'appointment',title:'Clinic follow-up',due:'Date not specified'}],language:'en'}),finishReason:'stop'};}});const result=await extract(fixture);assert.equal(called,0);assert.equal(options.model.modelId,HOSTED_MODEL);assert.equal(options.providerOptions.gateway.only[0],HOSTED_PROVIDER);assert.equal(options.maxOutputTokens,1200);assert.equal(result.mode,'hosted-demo-ai');assert.equal(result.verification,'unverified');
  let generated=false;const unavailable=createHostedExtractor({tokenProvider:async()=>{throw new Error('no local token');},generate:async()=>{generated=true;}});await assert.rejects(unavailable(fixture),/only in a configured Vercel deployment/);assert.equal(generated,false);});

test('hosted AI returns a clear fail-closed error when pinned route fails',async()=>{const extract=createHostedExtractor({tokenProvider:async()=>'token',generate:async()=>{throw new Error('provider route unavailable');}});await assert.rejects(extract(fixture),e=>e.status===502&&/No provider\/model fallback/.test(e.message));});

test('hosted AI rejects over-limit prompts and outputs before returning extraction data',async()=>{let tokens=0;const tooLong=createHostedExtractor({tokenProvider:async()=>{tokens++;return'token';},generate:async()=>({text:'{}'})});await assert.rejects(tooLong('x'.repeat(20_001)),e=>e.status===413);assert.equal(tokens,0);const tooBig=createHostedExtractor({tokenProvider:async()=>'token',generate:async()=>({text:'x'.repeat(32_001)})});await assert.rejects(tooBig(fixture),e=>e.status===502&&/size limit/.test(e.message));});

test('hosted synthetic workflow keeps upload transient and enforces patient/doctor gates',async()=>{
  const db=mockDb(),calls=[];const handler=createHostedHandler({db,fixture,env,extract:async text=>{calls.push(text);return {summary:'Synthetic',restrictions:[],instructions:[{type:'appointment',title:'Contact clinic to arrange a review',due:'2026-12-07'}],language:'en',verification:'unverified',mode:'hosted-demo-ai'};}});
  const unauth=await request(handler,'/api/state');assert.equal(unauth.status,401);const patient=await login(handler,'meera');
  const huge=await request(handler,'/api/upload','POST',{text:'x'.repeat(49_000),consent:true},{cookie:patient});assert.equal(huge.status,413);
  const bad=await request(handler,'/api/upload','POST',{text:'Patient: private non-synthetic record',consent:true},{cookie:patient});assert.equal(bad.status,400);assert.equal(db.snapshot().records.length,0);assert.equal(calls.length,0);
  const pdf=await request(handler,'/api/upload','POST',{pdfBase64:'JVBERi0xLjQ=',consent:true},{cookie:patient});assert.equal(pdf.status,415);
  const upload=await request(handler,'/api/upload','POST',{text:fixture,consent:true,caregiverConsent:true},{cookie:patient});assert.equal(upload.status,201);const {recordId}=await upload.json();assert.equal(JSON.stringify(db.snapshot()).includes('MEDBRIDGE SYNTHETIC DISCHARGE SUMMARY'),false);
  const extraction=await request(handler,'/api/extract','POST',{recordId,text:fixture},{cookie:patient,'x-vercel-oidc-token':'present'});assert.equal(extraction.status,200);assert.equal((await extraction.json()).extraction.verification,'unverified');assert.equal(calls.length,1);
  const premature=await request(handler,'/api/coordinate','POST',{recordId,patientApproved:true},{cookie:patient});assert.equal(premature.status,409);
  const corrected=await request(handler,'/api/correct','POST',{recordId,instructions:[{type:'appointment',title:'Contact clinic to arrange a review',due:'2026-12-07'}]},{cookie:patient});assert.equal(corrected.status,200);
  const doctor=await login(handler,'dr-lee');const approval=await request(handler,'/api/doctor-approve','POST',{recordId},{cookie:doctor});assert.equal(approval.status,200);
  const noPatientApproval=await request(handler,'/api/coordinate','POST',{recordId,patientApproved:false},{cookie:patient});assert.equal(noPatientApproval.status,400);
  const coordinated=await request(handler,'/api/coordinate','POST',{recordId,patientApproved:true},{cookie:patient});assert.equal(coordinated.status,200);const result=await coordinated.json();assert.ok(result.run.trace.some(x=>x.phase==='tool_call'));assert.equal(result.tasks.length,1);
  const caregiver=await login(handler,'caregiver');const view=await request(handler,'/api/state','GET',null,{cookie:caregiver});assert.equal((await view.json()).records.length,1);
  assert.equal(JSON.stringify(db.snapshot()).includes('Patient: private non-synthetic record'),false);
});

test('hosted role escalation and shared AI quota reject without invoking the model',async()=>{
  const db=mockDb({quota:false}),handler=createHostedHandler({db,fixture,env,extract:async()=>{throw new Error('must not run');}}),patient=await login(handler,'meera');
  const role=await request(handler,'/api/doctor-approve','POST',{recordId:'not-a-record'},{cookie:patient});assert.equal(role.status,403);
  const upload=await request(handler,'/api/upload','POST',{text:fixture,consent:true},{cookie:patient});const {recordId}=await upload.json();
  const res=await request(handler,'/api/extract','POST',{recordId,text:fixture},{cookie:patient,'x-vercel-oidc-token':'present'});assert.equal(res.status,429);assert.equal(db.aiCount(),1);assert.equal(db.snapshot().records[0].extraction,null);
});
