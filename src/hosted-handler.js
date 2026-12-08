import {randomBytes,randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createNeonDatabase} from './vercel-db.js';
import {createHostedExtractor} from './hosted-ai.js';
import {simulateExtraction} from './ai.js';
import {runOrchestrator} from './agent.js';
import {ROLES,USERNAMES} from './auth.js';

const root=fileURLToPath(new URL('..',import.meta.url));
const fixturePromise=readFile(new URL('../fixtures/synthetic-discharge-summary.txt',import.meta.url),'utf8').then(x=>x.trim());
const MAX_BODY=48_000;
function json(status,value,headers={}){return new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...headers}});}
function errorStatus(message,status=400){return Object.assign(new Error(message),{status});}
async function readBody(request){const reader=request.body?.getReader();if(!reader)throw errorStatus('Invalid JSON request.');let size=0,chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw errorStatus('Hosted request exceeds the 48 KB limit.',413);}chunks.push(value);}try{return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));}catch{throw errorStatus('Invalid JSON request.');}}
const tokenHash=token=>createHash('sha256').update(token).digest('hex');
const cookieToken=request=>request.headers.get('cookie')?.match(/(?:^|;\s*)mb_session=([^;]+)/)?.[1]||null;
function roleForUsername(username){return Object.entries(USERNAMES).find(([,name])=>name===username)?.[0]||null;}
function verifyHash(stored,password){const [scheme,salt,hash]=String(stored||'').split('$');if(scheme!=='scrypt'||!salt||!/^[a-f0-9]{128}$/i.test(hash||''))return false;const actual=scryptSync(String(password||''),Buffer.from(salt,'base64url'),64);return timingSafeEqual(actual,Buffer.from(hash,'hex'));}
function accountHashes(env){try{const obj=JSON.parse(env.MEDBRIDGE_DEMO_PASSWORD_HASHES||'{}');return obj&&typeof obj==='object'&&!Array.isArray(obj)?obj:{};}catch{return {};}}
function makeStore(db,loaded,{deferSave=false}={}){return {data:loaded.data,revision:loaded.revision,audit(action,details){this.data.audit.unshift({id:randomUUID(),at:new Date().toISOString(),action,details});this.data.audit=this.data.audit.slice(0,500);},async save(){if(!deferSave)this.revision=await db.saveState(this.revision,this.data);},async flush(){this.revision=await db.saveState(this.revision,this.data);}};}
function requireRole(actor,...allowed){if(!allowed.includes(actor))throw errorStatus('This role cannot perform that action.',403);}
function recordFor(data,id){const record=data.records.find(x=>x.id===id);if(!record)throw errorStatus('Record not found.',404);return record;}
function safeState(store,actor,aiConfigured){let records=store.data.records;if(actor==='caregiver')records=records.filter(r=>r.patientConsent&&r.caregiverConsent);if(['pharmacy','diagnostic-lab'].includes(actor))records=[];if(actor==='hospital-admin')records=records.map(r=>({id:r.id,label:r.label,doctorApproved:r.doctorApproved}));const ids=new Set(records.map(r=>r.id));const tasks=['pharmacy','diagnostic-lab'].includes(actor)?store.data.tasks.filter(t=>actor==='pharmacy'?t.type==='medication':t.type==='diagnostic'):actor==='caregiver'?store.data.tasks.filter(t=>ids.has(t.patientId)):store.data.tasks;const escalations=actor==='caregiver'?store.data.escalations.filter(e=>ids.has(e.patientId)):['pharmacy','diagnostic-lab'].includes(actor)?[]:store.data.escalations;const runs=['pharmacy','diagnostic-lab'].includes(actor)?[]:actor==='caregiver'?store.data.runs.filter(r=>ids.has(r.patientId)):store.data.runs;const audit=['pharmacy','diagnostic-lab'].includes(actor)?[]:actor==='caregiver'?store.data.audit.filter(a=>ids.has(a.details?.recordId||a.details?.patientId)):store.data.audit;return {actor,roles:ROLES,records,tasks,escalations,runs,audit,aiConfigured,aiProvider:aiConfigured?'vercel-nvidia-free':'unavailable',hosted:true,pdfSupported:false};}

export function createHostedHandler({db=createNeonDatabase(),extract=createHostedExtractor(),fixture,env=process.env,now=()=>new Date()}={}){
  const getFixture=fixture?Promise.resolve(fixture.trim()):fixturePromise;
  return async function handler(request){try{
    const url=new URL(request.url),path=url.pathname.replace(/\/$/,'')||'/',method=request.method;
    if(!path.startsWith('/api/'))return json(404,{error:'Not found.'});
    const aiAvailable=Boolean(env.VERCEL&&request.headers.get('x-vercel-oidc-token'));
    if(method==='POST'&&path==='/api/login'){
      const b=await readBody(request),actor=roleForUsername(String(b.username||'')),hash=accountHashes(env)[b.username];if(!env.MEDBRIDGE_DEMO_PASSWORD_HASHES)throw errorStatus('Hosted demo login is not configured. Set MEDBRIDGE_DEMO_PASSWORD_HASHES using scrypt hashes.',503);if(!actor||!hash||!verifyHash(hash,b.password))throw errorStatus('Invalid demo username or password.',401);
      const token=randomBytes(32).toString('base64url');await db.createSession(tokenHash(token),actor,new Date(now().getTime()+8*60*60*1000).toISOString());const store=makeStore(db,await db.loadState());store.audit('demo.login',{role:actor});await store.save();return json(200,{actor},{'set-cookie':`mb_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800; Secure`});
    }
    if(method==='POST'&&path==='/api/logout'){const token=cookieToken(request);if(token)await db.deleteSession(tokenHash(token));return json(200,{ok:true},{'set-cookie':'mb_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure'});}
    const rawToken=cookieToken(request),session=rawToken?await db.getSession(tokenHash(rawToken)):null,actor=session?.actor;
    if(method==='GET'&&path==='/api/state'){if(!actor)throw errorStatus('Sign in to the synthetic demo.',401);const store=makeStore(db,await db.loadState());return json(200,safeState(store,actor,aiAvailable));}
    if(!actor)throw errorStatus('Sign in to the synthetic demo.',401);
    const b=method==='POST'?await readBody(request):{};
    if(method==='POST'&&path==='/api/upload'){
      requireRole(actor,'patient');if(b.consent!==true)throw errorStatus('Patient consent is required before upload.');if(b.pdfBase64||String(b.fileName||'').toLowerCase().endsWith('.pdf'))throw errorStatus('PDF parsing is disabled in the hosted demo until a free Docling service is verified.',415);const fixtureText=await getFixture;if(String(b.text||'').trim()!==fixtureText)throw errorStatus('Hosted demo accepts only the included synthetic discharge summary. No other document was stored or sent to an AI provider.',400);
      const store=makeStore(db,await db.loadState()),record={id:randomUUID(),patientId:'synthetic-patient-001',label:'Synthetic patient · MB-2048',documentType:'text',createdAt:now().toISOString(),patientConsent:true,caregiverConsent:b.caregiverConsent===true,extraction:null,correctedInstructions:null};store.data.records.unshift(record);store.audit('document.received',{recordId:record.id,bytes:Buffer.byteLength(fixtureText),documentType:'text',storedDocument:false});await store.save();return json(201,{recordId:record.id,notice:'Included synthetic summary accepted. Source text is not retained.'});
    }
    if(method==='POST'&&path==='/api/extract'){
      requireRole(actor,'patient');const fixtureText=await getFixture;if(String(b.text||'').trim()!==fixtureText)throw errorStatus('Hosted AI accepts only the included synthetic discharge summary; no text was sent to the provider.',400);const store=makeStore(db,await db.loadState()),record=recordFor(store.data,b.recordId);if(!record.patientConsent)throw errorStatus('Consent is required.',403);if(record.doctorApproved)throw errorStatus('The doctor has already verified this extraction; create a new synthetic case to analyze again.',409);if(!aiAvailable)throw errorStatus('Hosted AI is unavailable outside an authenticated Vercel deployment. No network request was sent.',503);if(!(await db.allowAI(actor,now())))throw errorStatus('Hosted AI quota guard reached: maximum 30 requests per day globally and 3 per hour per role.',429);const extraction=await extract(fixtureText);record.extraction=extraction;record.correctedInstructions=null;delete record.patientCorrectionsAt;store.audit('document.ai_extracted',{recordId:record.id,mode:extraction.mode,verified:false});await store.save();return json(200,{extraction});
    }
    if(method==='POST'&&path==='/api/demo-extract'){
      requireRole(actor,'patient');const fixtureText=await getFixture;if(String(b.text||'').trim()!==fixtureText)throw errorStatus('Hosted demo accepts only the included synthetic discharge summary.',400);const store=makeStore(db,await db.loadState()),record=recordFor(store.data,b.recordId);if(!record.patientConsent)throw errorStatus('Consent is required.',403);if(record.doctorApproved)throw errorStatus('The doctor has already verified this extraction; create a new synthetic case to analyze again.',409);record.extraction=simulateExtraction(fixtureText);record.extraction.mode='demo-simulation';record.correctedInstructions=null;delete record.patientCorrectionsAt;store.audit('document.demo_simulated',{recordId:record.id,verified:false});await store.save();return json(200,{extraction:record.extraction});
    }
    if(method==='POST'&&path==='/api/correct'){
      requireRole(actor,'patient');const store=makeStore(db,await db.loadState()),record=recordFor(store.data,b.recordId);if(!record.extraction)throw errorStatus('Run extraction first.',409);if(record.doctorApproved)throw errorStatus('The doctor has verified this plan; corrections require a new synthetic case and verification.',409);const items=Array.isArray(b.instructions)?b.instructions:[];if(items.length>20)throw errorStatus('At most 20 instructions are allowed.');const fixtureText=await getFixture,allowedDates=new Set(['Date not specified',...(fixtureText.match(/\b\d{4}-\d{2}-\d{2}\b/g)||[])]);const safeItems=items.map(i=>{const title=String(i.title||'').trim(),due=String(i.due||'Date not specified').trim(),type=String(i.type||'');if(!['medication','appointment','diagnostic','recovery'].includes(type)||!title||!fixtureText.toLowerCase().includes(title.toLowerCase())||!allowedDates.has(due))throw errorStatus('Hosted corrections must stay within instructions and dates present in the included synthetic summary.');return {type,title,due};});record.correctedInstructions=safeItems;record.patientCorrectionsAt=now().toISOString();store.audit('patient.corrected_extraction',{recordId:record.id,count:safeItems.length});await store.save();return json(200,{ok:true});
    }
    if(method==='POST'&&path==='/api/doctor-approve'){
      requireRole(actor,'doctor');const store=makeStore(db,await db.loadState()),record=recordFor(store.data,b.recordId);if(!record.extraction||!record.patientCorrectionsAt)throw errorStatus('Patient must review and correct the extraction before doctor verification.',409);record.doctorApproved=true;record.doctorApprovedAt=now().toISOString();store.audit('doctor.verified_extraction',{recordId:record.id,doctor:'demo-clinician'});await store.save();return json(200,{ok:true});
    }
    if(method==='POST'&&path==='/api/coordinate'){
      requireRole(actor,'patient');if(b.patientApproved!==true)throw errorStatus('Patient must approve the coordination plan.');const store=makeStore(db,await db.loadState(),{deferSave:true}),record=recordFor(store.data,b.recordId);if(!record.doctorApproved)throw errorStatus('A doctor must verify the extraction first.',409);if(!record.patientConsent)throw errorStatus('Patient consent is required.',403);if(store.data.runs.some(run=>run.patientId===b.recordId))throw errorStatus('Coordination has already run for this synthetic case.',409);const result=await runOrchestrator(store,{patientId:b.recordId,actor,patientApproved:true});await store.flush();return json(200,result);
    }
    if(method==='POST'&&path==='/api/task-status'){
      const store=makeStore(db,await db.loadState()),task=store.data.tasks.find(t=>t.id===b.taskId);if(!task)throw errorStatus('Task not found.',404);const next=['completed','missed','problem'].includes(b.status)?b.status:null;if(!next)throw errorStatus('Unsupported task status.');if(actor==='patient'){}else if(actor==='pharmacy'&&task.type==='medication'&&next==='problem'){}else if(actor==='diagnostic-lab'&&task.type==='diagnostic'&&next==='problem'){}else if(actor==='doctor'&&next==='missed'){}else throw errorStatus('This role cannot update that task.',403);task.status=next;task.updatedAt=now().toISOString();task.updatedBy=actor;if(next==='problem')task.note='Logistics issue reported by demo role';store.audit('coordination.task_updated',{taskId:task.id,status:next,actor});await store.save();return json(200,{ok:true});
    }
    if(method==='GET'&&path==='/api/report'){
      requireRole(actor,'patient','doctor','hospital-admin');const store=makeStore(db,await db.loadState()),state=safeState(store,actor,aiAvailable);return json(200,{generatedAt:now().toISOString(),records:state.records.map(r=>({id:r.id,label:r.label,doctorApproved:r.doctorApproved,verification:r.extraction?.verification,mode:r.extraction?.mode})),tasks:state.tasks,openEscalations:state.escalations.filter(e=>e.status==='open')});
    }
    throw errorStatus('Not found.',404);
  }catch(error){const status=error.status||500,message=status>=500&&status!==502&&status!==503?'Hosted service error. Retry later; internal configuration and database details were not returned.':error.message||'Unexpected server error.';return json(status,{error:message});}}
}

export const hostedLimits={requestBytes:MAX_BODY,inputBytes:20_000,outputBytes:32_000,globalPerDay:30,perRolePerHour:3};
