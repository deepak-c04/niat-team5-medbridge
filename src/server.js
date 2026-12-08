import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname,join,normalize} from 'node:path';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createStore} from './store.js';
import {makeDemoAccounts,verifyLogin,ROLES} from './auth.js';
import {extractWithAI,simulateExtraction,configuredAI} from './ai.js';
import {extractPdfWithDocling} from './docling.js';
import {runOrchestrator} from './agent.js';
import {annotateExtraction,addEditedFieldIssues,resolveSafetyReview} from './provenance.js';
import {DEMO_DOCTOR_USERNAME,DEMO_PATIENT_ID,doctorAssigned,recordInRoleScope} from './access.js';

const root=fileURLToPath(new URL('..',import.meta.url));
const store=await createStore(process.env.MEDBRIDGE_DATA_FILE || join(root,'data','medbridge.sqlite'));
const sessions=new Map();
const demoAuth=makeDemoAccounts();
const roles=ROLES;
const digest=value=>createHash('sha256').update(value).digest('hex');
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'};
function session(req){const token=(req.headers.cookie||'').match(/(?:^|; )mb_session=([^;]+)/)?.[1],value=sessions.get(token);if(!value)return null;if(value.expires<=Date.now()){sessions.delete(token);return null;}return value.actor;}
function setSession(res,token){const secure=(process.env.NODE_ENV==='production'||res.socket.encrypted)?' Secure':'';res.setHeader('Set-Cookie',`mb_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`);}
function send(res,status,body,headers={}){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers});res.end(JSON.stringify(body));}
async function body(req,limit=60_000){let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>limit)throw Object.assign(new Error('Request exceeds the 60 KB demo limit.'),{status:413});chunks.push(chunk);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Object.assign(new Error('Invalid JSON request.'),{status:400});}}
function requireRole(actor,...allowed){if(!allowed.includes(actor))throw Object.assign(new Error('This role cannot perform that action.'),{status:403});}
function recordFor(id,actor){const r=store.data.records.find(x=>x.id===id);if(!r||!recordInRoleScope(r,actor))throw Object.assign(new Error('Record not found.'),{status:404});return r;}
function safeState(actor){let records=store.data.records.filter(r=>recordInRoleScope(r,actor));
 if(['pharmacy','diagnostic-lab'].includes(actor)) records=[];
 if(actor==='hospital-admin') records=records.map(r=>({id:r.id,label:r.label,doctorApproved:r.doctorApproved}));
 const authorizedIds=new Set(records.map(r=>r.id));
 const scoped=['patient','doctor','caregiver'].includes(actor);
 const tasks=['pharmacy','diagnostic-lab'].includes(actor)?store.data.tasks.filter(t=>actor==='pharmacy'?t.type==='medication':t.type==='diagnostic'):scoped?store.data.tasks.filter(t=>authorizedIds.has(t.patientId)):store.data.tasks;
 const escalations=scoped?store.data.escalations.filter(e=>authorizedIds.has(e.patientId)):['pharmacy','diagnostic-lab'].includes(actor)?[]:store.data.escalations;
 const runs=scoped?store.data.runs.filter(r=>authorizedIds.has(r.patientId)):['pharmacy','diagnostic-lab'].includes(actor)?[]:store.data.runs;
 const audit=scoped?store.data.audit.filter(a=>authorizedIds.has(a.details?.recordId||a.details?.patientId)):['pharmacy','diagnostic-lab'].includes(actor)?[]:store.data.audit;
 const aiProvider=configuredAI();
 return {actor,roles,records,tasks,escalations,runs,audit,assignedPatientCount:actor==='doctor'?new Set(records.map(r=>r.patientId)).size:undefined,aiConfigured:Boolean(aiProvider),aiProvider};
}
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(req.method==='POST'&&url.pathname==='/api/login'){const b=await body(req);const actor=verifyLogin(demoAuth.accounts,b.username,b.password);if(!actor)throw Object.assign(new Error('Invalid demo username or password.'),{status:401});const token=randomBytes(32).toString('hex');sessions.set(token,{actor,expires:Date.now()+8*60*60*1000});store.audit('demo.login',{role:actor});await store.save();setSession(res,token);return send(res,200,{actor});}
  if(req.method==='POST'&&url.pathname==='/api/logout'){const token=(req.headers.cookie||'').match(/(?:^|; )mb_session=([^;]+)/)?.[1];if(token)sessions.delete(token);res.setHeader('Set-Cookie','mb_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send(res,200,{ok:true});}
  const actor=session(req);
  if(req.method==='GET'&&url.pathname==='/api/state'){if(!actor)throw Object.assign(new Error('Sign in to the synthetic demo.'),{status:401});return send(res,200,safeState(actor));}
  if(url.pathname.startsWith('/api/')&&!actor)throw Object.assign(new Error('Sign in to the synthetic demo.'),{status:401});
  if(req.method==='POST'&&url.pathname==='/api/upload'){
   requireRole(actor,'patient');const b=await body(req,7_000_000);if(b.consent!==true)throw Object.assign(new Error('Patient consent is required before upload.'),{status:400});
   const text=String(b.text||'');let documentType='text',bytes=Buffer.byteLength(text),sourceDigest;if(b.pdfBase64){const data=Buffer.from(String(b.pdfBase64),'base64');if(!String(b.fileName||'').toLowerCase().endsWith('.pdf')||data.length<5||data.length>5_000_000||data.subarray(0,5).toString()!=='%PDF-')throw Object.assign(new Error('Upload a valid PDF up to 5 MB.'),{status:400});documentType='pdf';bytes=data.length;sourceDigest=digest(data);}else if(!text.trim()||bytes>40000)throw Object.assign(new Error('Upload a non-empty text discharge summary up to 40 KB.'),{status:400});else sourceDigest=digest(text);
   const record={id:randomUUID(),patientId:DEMO_PATIENT_ID,assignedDoctorUsername:DEMO_DOCTOR_USERNAME,label:'Synthetic patient · MB-2048',documentType,sourceDigest,createdAt:new Date().toISOString(),patientConsent:true,caregiverConsent:b.caregiverConsent===true,extraction:null,correctedInstructions:null,doctorApproved:false};
   store.data.records.unshift(record);store.audit('document.received',{recordId:record.id,bytes,documentType,storedDocument:false});await store.save();return send(res,201,{recordId:record.id,notice:'Document processed transiently; source text is not retained.'});
  }
  if(req.method==='POST'&&url.pathname==='/api/caregiver-consent'){
   requireRole(actor,'patient');const b=await body(req);if(typeof b.consent!=='boolean')throw Object.assign(new Error('Choose whether caregiver access is allowed.'),{status:400});const rec=recordFor(b.recordId,actor);if(b.consent&&!rec.patientConsent)throw Object.assign(new Error('Patient document consent is required before granting caregiver access.'),{status:403});rec.caregiverConsent=b.consent;store.audit('patient.caregiver_consent_changed',{recordId:rec.id,granted:b.consent});await store.save();return send(res,200,{ok:true,caregiverConsent:rec.caregiverConsent});
  }
  if(req.method==='POST'&&url.pathname==='/api/extract'){
   requireRole(actor,'patient');const b=await body(req,7_000_000);const rec=recordFor(b.recordId,actor);if(!rec.patientConsent)throw Object.assign(new Error('Consent is required.'),{status:403});
   let text=String(b.text||'');if(b.pdfBase64){const data=Buffer.from(String(b.pdfBase64),'base64');if(data.length>5_000_000||data.subarray(0,5).toString()!=='%PDF-')throw Object.assign(new Error('Upload a valid PDF up to 5 MB.'),{status:400});if(digest(data)!==rec.sourceDigest)throw Object.assign(new Error('The PDF differs from the consented upload; upload it again.'),{status:409});text=await extractPdfWithDocling(data,{baseUrl:process.env.DOCLING_URL,apiKey:process.env.DOCLING_SERVE_API_KEY});}else if(digest(text)!==rec.sourceDigest)throw Object.assign(new Error('The text differs from the consented upload; upload it again.'),{status:409});if(!text.trim())throw Object.assign(new Error('Add the discharge text to analyze.'),{status:400});
   const checked=annotateExtraction(text,await extractWithAI(text));rec.extraction=checked.extraction;rec.safetyReview=checked.safetyReview;rec.correctedInstructions=null;rec.patientCorrectionsAt=null;rec.doctorApproved=false;delete rec.doctorApprovedAt;store.audit('document.ai_extracted',{recordId:rec.id,mode:rec.extraction.mode,verified:false,reviewIssues:rec.safetyReview.issues.length});await store.save();return send(res,200,{extraction:rec.extraction,safetyReview:rec.safetyReview});
  }
  if(req.method==='POST'&&url.pathname==='/api/demo-extract'){
   requireRole(actor,'patient');const b=await body(req,7_000_000);const rec=recordFor(b.recordId,actor);if(!rec.patientConsent)throw Object.assign(new Error('Consent is required.'),{status:403});
   let text=String(b.text||'');if(b.pdfBase64){const data=Buffer.from(String(b.pdfBase64),'base64');if(data.length>5_000_000||data.subarray(0,5).toString()!=='%PDF-')throw Object.assign(new Error('Upload a valid PDF up to 5 MB.'),{status:400});if(digest(data)!==rec.sourceDigest)throw Object.assign(new Error('The PDF differs from the consented upload; upload it again.'),{status:409});text=await extractPdfWithDocling(data,{baseUrl:process.env.DOCLING_URL,apiKey:process.env.DOCLING_SERVE_API_KEY});}else if(digest(text)!==rec.sourceDigest)throw Object.assign(new Error('The text differs from the consented upload; upload it again.'),{status:409});
   const checked=annotateExtraction(text,simulateExtraction(text));rec.extraction=checked.extraction;rec.safetyReview=checked.safetyReview;rec.correctedInstructions=null;rec.patientCorrectionsAt=null;rec.doctorApproved=false;delete rec.doctorApprovedAt;store.audit('document.demo_simulated',{recordId:rec.id,verified:false,reviewIssues:rec.safetyReview.issues.length});await store.save();return send(res,200,{extraction:rec.extraction,safetyReview:rec.safetyReview});
  }
  if(req.method==='POST'&&url.pathname==='/api/correct'){
   requireRole(actor,'patient');const b=await body(req);const rec=recordFor(b.recordId,actor);if(!rec.extraction)throw Object.assign(new Error('Run extraction first.'),{status:409});
   const items=Array.isArray(b.instructions)?b.instructions:[];if(items.length>20)throw Object.assign(new Error('At most 20 instructions are allowed.'),{status:400});if(store.data.runs.some(x=>x.patientId===rec.id))throw Object.assign(new Error('Corrections are locked after coordination; create a new synthetic case.'),{status:409});
   const next=items.map(i=>({type:['medication','appointment','diagnostic','recovery'].includes(i.type)?i.type:'recovery',title:String(i.title||'').slice(0,240),due:String(i.due||'Date not specified').slice(0,80)}));const previous=rec.correctedInstructions??rec.extraction.instructions??[],comparable=x=>x?{type:x.type,title:x.title,due:x.due}:null;const changed=[];for(let i=0;i<Math.max(previous.length,next.length);i++)if(JSON.stringify(comparable(previous[i]))!==JSON.stringify(comparable(next[i])))changed.push(i);
   rec.correctedInstructions=next;rec.safetyReview=addEditedFieldIssues(rec.safetyReview,changed,changed.map(i=>rec.extraction.instructions[i]?.provenance?.sourceLine||null));if(changed.length){rec.safetyReview.status='pending';rec.safetyReview.required=true;delete rec.safetyReview.resolvedAt;delete rec.excludedInstructionIndexes;}rec.patientCorrectionsAt=new Date().toISOString();if(rec.doctorApproved){rec.doctorApproved=false;delete rec.doctorApprovedAt;}store.audit('patient.corrected_extraction',{recordId:rec.id,count:items.length,changedFields:changed.length,doctorApprovalInvalidated:Boolean(changed.length)});await store.save();return send(res,200,{ok:true,changedFields:changed.length,reviewRequired:rec.safetyReview.status==='pending'});
  }
  if(req.method==='POST'&&url.pathname==='/api/doctor-approve'){
   requireRole(actor,'doctor');const b=await body(req);const rec=recordFor(b.recordId,actor);if(!rec.extraction||!rec.patientCorrectionsAt)throw Object.assign(new Error('Patient must review and correct the extraction before doctor verification.'),{status:409});if(!rec.extraction.provenance?.version)throw Object.assign(new Error('Field provenance is missing; re-upload and review this synthetic document.'),{status:409});const resolved=resolveSafetyReview(rec.safetyReview,b.resolutions,new Date().toISOString());if(!resolved.ok)throw Object.assign(new Error('Doctor must resolve every issue; ambiguous or conflicting items must be excluded from coordination.'),{status:409});rec.safetyReview=resolved.safetyReview;rec.excludedInstructionIndexes=resolved.excludedInstructionIndexes;
   rec.doctorApproved=true;rec.doctorApprovedAt=new Date().toISOString();store.audit('doctor.verified_extraction',{recordId:rec.id,doctor:'demo-clinician',issueResolutions:rec.safetyReview.resolutions,excludedInstructionIndexes:rec.excludedInstructionIndexes});await store.save();return send(res,200,{ok:true,excludedInstructionIndexes:rec.excludedInstructionIndexes});
  }
  if(req.method==='POST'&&url.pathname==='/api/coordinate'){
   requireRole(actor,'patient');const b=await body(req),rec=recordFor(b.recordId,actor);if(b.patientApproved!==true)throw Object.assign(new Error('Patient must approve the coordination plan.'),{status:400});if(!rec.doctorApproved)throw Object.assign(new Error('A doctor must verify the current extraction first.'),{status:409});if(!rec.patientConsent)throw Object.assign(new Error('Patient consent is required.'),{status:403});const result=await runOrchestrator(store,{patientId:b.recordId,actor,patientApproved:true});return send(res,200,result);
  }
  if(req.method==='POST'&&url.pathname==='/api/task-status'){
   const b=await body(req),task=store.data.tasks.find(t=>t.id===b.taskId);if(!task)throw Object.assign(new Error('Task not found.'),{status:404});if(actor==='doctor'&&!doctorAssigned(store.data.records.find(r=>r.id===task.patientId)))throw Object.assign(new Error('This task is outside the doctor’s synthetic assignment.'),{status:404});
   const next=['completed','missed','problem'].includes(b.status)?b.status:null;if(!next)throw Object.assign(new Error('Unsupported task status.'),{status:400});
   if(actor==='patient'){}else if(actor==='pharmacy'&&task.type==='medication'&&next==='problem'){}else if(actor==='diagnostic-lab'&&task.type==='diagnostic'&&next==='problem'){}else if(actor==='doctor'&&next==='missed'){}else throw Object.assign(new Error('This role cannot update that task.'),{status:403});
   task.status=next;task.updatedAt=new Date().toISOString();task.updatedBy=actor;if(next==='problem'){task.note='Logistics issue reported by demo role';if(!store.data.escalations.some(x=>x.taskId===task.id&&x.status==='open'))store.data.escalations.unshift({id:randomUUID(),patientId:task.patientId,taskId:task.id,message:`Logistics issue reported for ${task.title}. Human follow-up required; no clinical instruction was changed.`,status:'open',createdAt:task.updatedAt});}else if(b.note)task.note=String(b.note).slice(0,300);store.audit('coordination.task_updated',{taskId:task.id,status:next,actor});await store.save();return send(res,200,{ok:true});
  }
  if(req.method==='GET'&&url.pathname==='/api/report'){requireRole(actor,'patient','doctor','hospital-admin');const state=safeState(actor);return send(res,200,{generatedAt:new Date().toISOString(),records:state.records.map(r=>({id:r.id,label:r.label,doctorApproved:r.doctorApproved,verification:r.extraction?.verification,mode:r.extraction?.mode})),tasks:state.tasks,openEscalations:state.escalations.filter(e=>e.status==='open')});}
  if(req.method==='GET'){
   const path=url.pathname==='/'?'/index.html':normalize(url.pathname).replace(/^\.\./,'');const file=join(root,'public',path);const data=await readFile(file);res.writeHead(200,{'content-type':mime[extname(file)]||'application/octet-stream','x-content-type-options':'nosniff','cache-control':'no-store'});return res.end(data);
  }
  send(res,404,{error:'Not found'});
 }catch(e){send(res,e.status||500,{error:e.message||'Unexpected server error.'});}
});
const port=Number(process.env.PORT||4173);server.listen(port,'127.0.0.1',()=>{console.log(`MEDBRIDGE local demo at http://127.0.0.1:${port}`);console.log(`Ephemeral demo logins for this run: ${Object.entries({patient:'meera',doctor:'dr-lee','hospital-admin':'admin',caregiver:'caregiver',pharmacy:'pharmacy','diagnostic-lab':'lab'}).map(([role,user])=>`${user}=${demoAuth.passwords[role]}`).join(' ')}`);});
export {server,demoAuth};
