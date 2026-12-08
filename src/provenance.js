import {createHash} from 'node:crypto';

const LABELS={medication:['Medication'],appointment:['Follow-up','Appointment'],diagnostic:['Test','Diagnostic test'],recovery:['Recovery']};
const sha256=value=>createHash('sha256').update(String(value),'utf8').digest('hex');
const datePattern=/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/g;
const dosePattern=/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|units?|tabs?|tablets?|capsules?)\b/gi;
const intervalPattern=/\b\d+\s*(?:days?|weeks?|months?)\b/gi;

function labeledLines(text){
  let offset=0;const out=[];
  for(const [index,line] of text.split(/\r?\n/).entries()){
    const match=line.match(/^\s*(Medication|Follow-up|Appointment|Test|Diagnostic test|Recovery)\s*:\s*/i);
    if(match){const label=match[1],type=Object.entries(LABELS).find(([,labels])=>labels.some(x=>x.toLowerCase()===label.toLowerCase()))?.[0]||'recovery';out.push({line,index:index+1,offset,label,type,valueStart:match[0].length,value:line.slice(match[0].length)});}
    offset+=line.length+1;
  }
  return out;
}

function fieldSpan(line,start,end){return {lineNumber:line.index,startColumn:start+1,endColumn:end+1,sourceLineHash:sha256(line.line)};}

function issue(code,instructionIndex,type,sourceLine,message){
  const id=`${code}-${instructionIndex}-${sourceLine||0}`;
  return {id,code,instructionIndex,type,sourceLine:sourceLine||null,message};
}

export function annotateExtraction(text,extraction){
  const lines=labeledLines(String(text)),issues=[],sourceDigest=sha256(text);
  const instructions=(extraction.instructions||[]).map((item,index)=>{
    const title=String(item.title||''),due=String(item.due||'Date not specified'),titleNeedle=title.toLowerCase();
    const matching=lines.filter(line=>titleNeedle&&line.value.toLowerCase().includes(titleNeedle));
    const typed=matching.filter(line=>line.type===item.type);
    const source=typed[0]||matching[0]||lines.find(line=>line.type===item.type)||null;
    const evidence={sourceLabel:source?.label||null,sourceLine:source?.index||null,sourceLineHash:source?sha256(source.line):null,fields:{}};
    const titleAt=source&&title?source.line.toLowerCase().indexOf(title.toLowerCase(),source.valueStart):-1;
    if(source)evidence.fields.type=fieldSpan(source,0,source.valueStart-1);
    if(titleAt>=0)evidence.fields.title=fieldSpan(source,titleAt,titleAt+title.length);
    const dates=[...(source?.line.matchAll(datePattern)||[])];
    const dueDate=due!=='Date not specified'&&dates.find(match=>match[0]===due);
    if(dueDate)evidence.fields.due=fieldSpan(source,dueDate.index,dueDate.index+dueDate[0].length);
    else evidence.fields.due={lineNumber:source?.index||null,explicit:false,sourceLineHash:source?sha256(source.line):null};
    if(!source||titleAt<0)issues.push(issue('unsupported-field',index,item.type,source?.index,'An extracted instruction could not be located in the uploaded source.'));
    if(source&&source.type!==item.type)issues.push(issue('unsupported-type',index,item.type,source.index,'The source label does not support this task category.'));
    if(due!=='Date not specified'&&!dueDate)issues.push(issue('unsupported-date',index,item.type,source?.index,'The extracted date is not present in its source line.'));
    if(dates.length>1&&new Set(dates.map(x=>x[0])).size>1)issues.push(issue('conflicting-dates',index,item.type,source.index,'Multiple dates appear in one source line.'));
    if(source?.type==='medication'){
      const doses=[...(source.line.matchAll(dosePattern))].map(x=>x[0].toLowerCase().replace(/\s+/g,''));
      if(new Set(doses).size>1)issues.push(issue('conflicting-doses',index,item.type,source.index,'Multiple medication amounts appear in one source line.'));
    }
    const intervals=source?[...(source.line.matchAll(intervalPattern))].map(x=>x[0].toLowerCase().replace(/\s+/g,'')):[];
    if(new Set(intervals).size>1)issues.push(issue('conflicting-intervals',index,item.type,source.index,'Multiple recovery intervals appear in one source line.'));
    if(source&&/\b(?:unclear|uncertain|conflicting|ambiguous|maybe)\b/i.test(source.value))issues.push(issue('ambiguous-wording',index,item.type,source.index,'The source wording is marked as uncertain or conflicting.'));
    return {...item,provenance:{sourceLine:source?.index||null,sourceLabel:source?.label||null,sourceLineHash:source?sha256(source.line):null,fields:evidence.fields}};
  });
  const unique=[...new Map(issues.map(x=>[x.id,x])).values()];
  return {extraction:{...extraction,instructions,provenance:{version:1,sourceDigest}},safetyReview:{required:unique.length>0,status:unique.length?'pending':'clear',issues:unique}};
}

export function addEditedFieldIssues(review,changedIndexes,sourceLines=[]){
  const issues=[...(review?.issues||[])];
  for(const index of changedIndexes){
    const line=sourceLines[index]||null,id=`patient-edited-field-${index}-${line||0}`;
    if(!issues.some(x=>x.id===id))issues.push(issue('patient-edited-field',index,null,line,'A patient-edited field requires clinician comparison with the original source.'));
  }
  return {required:issues.length>0,status:issues.length?'pending':'clear',issues};
}

export function resolveSafetyReview(review,resolutions,resolvedAt){
  const issues=review?.issues||[];if(!Array.isArray(resolutions))return {ok:false};
  const byId=new Map(resolutions.map(x=>[x.issueId,x.action]));if(byId.size!==resolutions.length)return {ok:false};
  const mustExclude=new Set(['conflicting-dates','conflicting-doses','conflicting-intervals','ambiguous-wording']);
  if(issues.some(x=>!['verify','exclude'].includes(byId.get(x.id))||(mustExclude.has(x.code)&&byId.get(x.id)!=='exclude'))||resolutions.some(x=>!issues.some(i=>i.id===x.issueId)))return {ok:false};
  const excludedInstructionIndexes=[...new Set(issues.filter(x=>byId.get(x.id)==='exclude').map(x=>x.instructionIndex))].filter(Number.isInteger);
  return {ok:true,excludedInstructionIndexes,safetyReview:{...review,status:'clear',required:false,resolvedAt,resolutions:issues.map(x=>({issueId:x.id,action:byId.get(x.id)}))}};
}
