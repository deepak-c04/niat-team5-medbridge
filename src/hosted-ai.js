import {createGateway} from '@ai-sdk/gateway';
import {generateText} from 'ai';
import {getVercelOidcToken} from '@vercel/oidc';

export const HOSTED_MODEL='nvidia/nemotron-3.5-lightning-free';
export const HOSTED_PROVIDER='nvidia';
const SYSTEM=`Extract only facts explicitly stated in the synthetic discharge summary. For each instruction, copy a verbatim phrase from the source and preserve any stated due date; never paraphrase. Return JSON with summary, restrictions (array), instructions (array of {type,title,due}), language. type must be medication, appointment, diagnostic, or recovery. Do not diagnose, prescribe, recommend or alter treatment. Output JSON only.`;

export function createHostedExtractor({tokenProvider=getVercelOidcToken,generate=generateText,fetchImpl=fetch}={}) {
  return async function extract(text) {
    if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>20_000)throw Object.assign(new Error('Synthetic summary exceeds the hosted AI input limit.'),{status:413});
    let token;
    try{token=await tokenProvider();}catch{throw Object.assign(new Error('Vercel AI Gateway authentication is unavailable. This route runs only in a configured Vercel deployment.'),{status:503});}
    if(!token)throw Object.assign(new Error('Vercel AI Gateway authentication is unavailable.'),{status:503});
    try{
      const gateway=createGateway({apiKey:async()=>token,fetch:fetchImpl});
      const result=await generate({model:gateway(HOSTED_MODEL),system:SYSTEM,prompt:text,temperature:0,maxOutputTokens:1200,providerOptions:{gateway:{only:[HOSTED_PROVIDER]}},abortSignal:AbortSignal.timeout(30_000)});
      const output=String(result.text||'');if(Buffer.byteLength(output,'utf8')>32_000)throw new Error('Hosted AI response exceeded the size limit.');
      let parsed;try{parsed=JSON.parse(output);}catch{throw new Error('Hosted AI returned invalid JSON.');}
      if(!parsed||Array.isArray(parsed)||typeof parsed!=='object'||!Array.isArray(parsed.instructions)||!Array.isArray(parsed.restrictions)||parsed.instructions.length>20||parsed.restrictions.length>20)throw new Error('Hosted AI response did not match the extraction schema.');
      const typeMap={medication:'medication',appointment:'appointment','follow-up':'appointment',diagnostic:'diagnostic','diagnostic-test':'diagnostic',recovery:'recovery'},source=text.toLowerCase(),allowedDates=new Set(['Date not specified',...(text.match(/\b\d{4}-\d{2}-\d{2}\b/g)||[])]);
      const instructions=parsed.instructions.map(i=>{const rawType=String(i?.type||'').toLowerCase(),type=typeMap[rawType];if(!type)throw new Error('Hosted AI returned an unsupported instruction type.');return {type,title:String(i?.title||'').trim().slice(0,240),due:String(i?.due||'Date not specified').trim().slice(0,80)};});
      if(instructions.some(i=>!i.title||!source.includes(i.title.toLowerCase())||!allowedDates.has(i.due)))throw new Error('Hosted AI returned content outside the included synthetic source.');
      const lineValue=label=>text.split(/\r?\n/).find(line=>new RegExp(`^${label}\\s*:`,`i`).test(line))?.replace(new RegExp(`^${label}\\s*:\\s*`,`i`),'')||'';
      const rawLanguage=String(parsed.language||'en').toLowerCase(),language=['en','te'].includes(rawLanguage)?rawLanguage:'en';
      return {summary:lineValue('Summary').slice(0,1000),restrictions:lineValue('Restrictions')?[lineValue('Restrictions').slice(0,240)]:[],instructions,language,verification:'unverified',mode:'hosted-nvidia-free'};
    }catch(error){
      if(error?.status)throw error;
      const safeMessage=/size limit|invalid JSON|extraction schema|outside the included synthetic source|unsupported instruction type/.test(String(error?.message||''))?error.message:'The pinned free NVIDIA route is unavailable or returned an error. No provider/model fallback was attempted.';
      throw Object.assign(new Error(safeMessage),{status:502});
    }
  };
}
