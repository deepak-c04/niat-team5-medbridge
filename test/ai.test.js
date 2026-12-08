import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {configuredAI,extractWithAI} from '../src/ai.js';

async function serve(handler) {
  const server=createServer(handler);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {server,url:`http://127.0.0.1:${server.address().port}`};
}

test('AI config only enables Ollama on loopback and OpenAI with a server key',()=>{
  assert.equal(configuredAI({MEDBRIDGE_AI_PROVIDER:'ollama'}),'ollama');
  assert.equal(configuredAI({MEDBRIDGE_AI_PROVIDER:'ollama',MEDBRIDGE_OLLAMA_URL:'http://example.com:11434'}),null);
  assert.equal(configuredAI({OPENAI_API_KEY:'server-only'}),'openai');
  assert.equal(configuredAI({}),null);
});

test('Ollama sends bounded prompt and returns a clearly unverified real-provider result',async t=>{
  let received;
  const {server,url}=await serve(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    received={path:req.url,body:JSON.parse(Buffer.concat(chunks).toString())};
    const extraction={summary:'Fictional recovery summary',restrictions:['Use written restrictions'],instructions:[{type:'Follow-up',title:'Contact clinic',due:'Date not specified'}],language:'en'};
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({message:{role:'assistant',content:JSON.stringify(extraction)}}));
  });
  t.after(()=>server.close());
  const result=await extractWithAI('Synthetic discharge text',{provider:'ollama',ollamaUrl:url,model:'test-model'});
  assert.equal(received.path,'/api/chat');
  assert.equal(received.body.model,'test-model');
  assert.equal(received.body.stream,false);
  assert.equal(received.body.format,'json');
  assert.equal(received.body.think,false);
  assert.equal(received.body.messages[1].content,'Synthetic discharge text');
  assert.match(received.body.messages[0].content,/Do not diagnose/);
  assert.equal(result.mode,'live-ai-ollama');
  assert.equal(result.verification,'unverified');
  assert.equal(result.instructions[0].type,'appointment');
});

test('Ollama refuses remote URLs and rejects oversized responses',async t=>{
  await assert.rejects(extractWithAI('Synthetic',{provider:'ollama',ollamaUrl:'http://example.com:11434'}),e=>e.status===503);
  const {server,url}=await serve((req,res)=>{
    const response='x'.repeat(70_000);
    res.writeHead(200,{'content-type':'application/json','content-length':String(response.length)});
    res.end(response);
  });
  t.after(()=>server.close());
  await assert.rejects(extractWithAI('Synthetic',{provider:'ollama',ollamaUrl:url}),e=>e.status===502&&/size limit/.test(e.message));
});
