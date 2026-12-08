import {createGateway} from '@ai-sdk/gateway';
import {generateText} from 'ai';
import {getVercelOidcToken} from '@vercel/oidc';

export const HOSTED_MODEL='nvidia/nemotron-3.5-lightning-free';
export const HOSTED_PROVIDER='nvidia';
const SYSTEM=`Extract only facts explicitly stated in the synthetic discharge summary. Return JSON with summary, restrictions (array), instructions (array of {type,title,due}), language. type must be medication, appointment, diagnostic, or recovery. Do not diagnose, prescribe, recommend or alter treatment. Output JSON only.`;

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
      const typeMap={medication:'medication',appointment:'appointment','follow-up':'appointment',diagnostic:'diagnostic','diagnostic-test':'diagnostic',recovery:'recovery'};
      return {summary:String(parsed.summary||'').slice(0,1000),restrictions:parsed.restrictions.map(x=>String(x).slice(0,240)),instructions:parsed.instructions.map(i=>({type:typeMap[String(i?.type||'').toLowerCase()]||'recovery',title:String(i?.title||'').slice(0,240),due:String(i?.due||'Date not specified').slice(0,80)})),language:String(parsed.language||'en').slice(0,20),verification:'unverified',mode:'hosted-demo-ai'};
    }catch(error){
      if(error?.status)throw error;
      const safeMessage=String(error?.message||'').includes('size limit')||String(error?.message||'').includes('invalid JSON')||String(error?.message||'').includes('extraction schema')?error.message:'The pinned free NVIDIA route is unavailable or returned an error. No provider/model fallback was attempted.';
      throw Object.assign(new Error(safeMessage),{status:502});
    }
  };
}
