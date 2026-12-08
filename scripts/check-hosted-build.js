import {access,readdir,readFile} from 'node:fs/promises';
const required=['api/login.js','api/logout.js','api/state.js','api/upload.js','api/extract.js','api/demo-extract.js','api/correct.js','api/doctor-approve.js','api/coordinate.js','api/task-status.js','api/caregiver-consent.js','api/report.js','vercel.json','db/migrations/001_initial.sql','src/hosted-handler.js','src/vercel-entry.js','src/vercel-db.js','src/hosted-ai.js','public/index.html','public/app.js'];
for(const file of required)await access(file);
const pkg=JSON.parse(await readFile('package.json','utf8'));
for(const name of ['@ai-sdk/gateway','@neondatabase/serverless','@vercel/oidc','ai'])if(!pkg.dependencies?.[name])throw new Error(`Missing deployment dependency: ${name}`);
const config=JSON.parse(await readFile('vercel.json','utf8'));
if(config.outputDirectory!=='public'||config.functions?.['api/*.js']?.maxDuration!==45)throw new Error('Hosted runtime configuration is invalid.');
const routes=required.filter(file=>file.startsWith('api/'));
const discovered=(await readdir('api')).filter(file=>file.endsWith('.js')).map(file=>`api/${file}`).sort();
if(routes.length!==12||JSON.stringify([...routes].sort())!==JSON.stringify(discovered))throw new Error('Hosted deployment must define exactly twelve routes within the 12-function Hobby limit.');
for(const route of routes){const source=await readFile(route,'utf8');if(!source.includes("export default {fetch:handleVercelRequest}")||!source.includes('export const maxDuration=45'))throw new Error(`Vercel web handler shape or duration is invalid: ${route}`);}
console.log('Hosted build manifest valid; no credentials, database, or AI request required.');
