import {createHostedHandler} from './hosted-handler.js';

let handle;
export function handleVercelRequest(request){
  if(!process.env.DATABASE_URL)return new Response(JSON.stringify({error:'Hosted storage is not configured. Set DATABASE_URL.'}),{status:503,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
  handle ||= createHostedHandler();
  return handle(request);
}
