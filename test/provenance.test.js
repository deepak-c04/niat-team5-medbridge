import test from 'node:test';
import assert from 'node:assert/strict';
import {annotateExtraction,addEditedFieldIssues,resolveSafetyReview} from '../src/provenance.js';

test('field provenance stores line hashes and spans without storing source excerpts',()=>{
  const source='MEDBRIDGE SYNTHETIC\nMedication: Take one 5 mg tablet daily.\nFollow-up: Call clinic on 2026-12-09';
  const result=annotateExtraction(source,{instructions:[{type:'medication',title:'Take one 5 mg tablet daily.',due:'Date not specified'},{type:'appointment',title:'Call clinic',due:'2026-12-09'}]});
  assert.equal(result.safetyReview.status,'clear');
  assert.equal(result.extraction.instructions[0].provenance.sourceLine,2);
  assert.ok(result.extraction.instructions[0].provenance.fields.title.startColumn>1);
  const stored=JSON.stringify(result);assert.equal(stored.includes('Take one 5 mg tablet daily.'),true,'extracted task is structured data');assert.equal(stored.includes('MEDBRIDGE SYNTHETIC'),false);assert.equal(stored.includes('Call clinic on'),false);assert.match(result.extraction.instructions[0].provenance.sourceLineHash,/^[a-f0-9]{64}$/);
});

test('unsupported fields and dates plus conflicting medication doses and dates require clinician review',()=>{
  const source='Medication: Take 5 mg daily, then 10 mg nightly; follow up on 2026-12-09 or 2026-12-12. PRIVATE_SOURCE_SENTINEL';
  const result=annotateExtraction(source,{instructions:[{type:'appointment',title:'Take 5 mg daily',due:'2026-12-20'},{type:'appointment',title:'Schedule a specialist visit',due:'2026-12-20'}]});
  const codes=new Set(result.safetyReview.issues.map(x=>x.code));
  for(const code of ['unsupported-field','unsupported-date','conflicting-dates','conflicting-doses','unsupported-type'])assert.ok(codes.has(code),`expected ${code}`);
  assert.equal(result.safetyReview.status,'pending');assert.equal(result.safetyReview.required,true);
  assert.equal(JSON.stringify(result).includes('PRIVATE_SOURCE_SENTINEL'),false);
});

test('patient-edited fields add clinician issues and remain pending',()=>{
  const review=addEditedFieldIssues({required:false,status:'clear',issues:[]},[0,2],[4,null,8]);
  assert.equal(review.status,'pending');assert.equal(review.required,true);assert.equal(review.issues.length,2);assert.ok(review.issues.every(x=>x.code==='patient-edited-field'));
});

test('doctor cannot accept unresolved contradictions; exclusion resolves without rewriting the instruction',()=>{
  const review={required:true,status:'pending',issues:[{id:'conflicting-doses-0-2',code:'conflicting-doses',instructionIndex:0},{id:'patient-edited-field-1-4',code:'patient-edited-field',instructionIndex:1}]};
  assert.equal(resolveSafetyReview(review,[{issueId:'conflicting-doses-0-2',action:'verify'},{issueId:'patient-edited-field-1-4',action:'verify'}],'now').ok,false);
  const resolved=resolveSafetyReview(review,[{issueId:'conflicting-doses-0-2',action:'exclude'},{issueId:'patient-edited-field-1-4',action:'verify'}],'now');
  assert.equal(resolved.ok,true);assert.deepEqual(resolved.excludedInstructionIndexes,[0]);assert.equal(resolved.safetyReview.issues[0].code,'conflicting-doses');assert.equal(resolveSafetyReview(review,[{issueId:'unknown',action:'verify'}],'now').ok,false);
});
