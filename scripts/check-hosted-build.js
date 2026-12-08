import {access,readFile} from 'node:fs/promises';
const required=['api/[...path].js','vercel.json','db/migrations/001_initial.sql','src/hosted-handler.js','src/vercel-db.js','src/hosted-ai.js','public/index.html','public/app.js'];
for(const file of required)await access(file);
const pkg=JSON.parse(await readFile('package.json','utf8'));
for(const name of ['@ai-sdk/gateway','@neondatabase/serverless','@vercel/oidc','ai'])if(!pkg.dependencies?.[name])throw new Error(`Missing deployment dependency: ${name}`);
const config=JSON.parse(await readFile('vercel.json','utf8'));
if(config.outputDirectory!=='public'||config.functions?.['api/[...path].js']?.maxDuration>60)throw new Error('Hosted runtime configuration is invalid.');
console.log('Hosted build manifest valid; no credentials, database, or AI request required.');
