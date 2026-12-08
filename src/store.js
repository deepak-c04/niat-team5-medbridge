import {DatabaseSync} from 'node:sqlite';
import {mkdir,chmod} from 'node:fs/promises';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
const TABLES={records:'record',tasks:'task',escalations:'escalation',runs:'run',audit:'audit'};
export async function createStore(file) {
  await mkdir(dirname(file),{recursive:true,mode:0o700});
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS escalations(id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, task_id TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, payload TEXT NOT NULL);`);
  await chmod(file,0o600).catch(()=>{});
  const version=db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version||0;
  if(version<1){db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(1,?)').run(new Date().toISOString());}
  const data={records:[],tasks:[],escalations:[],runs:[],audit:[]};
  for(const [key,table] of Object.entries(TABLES)) data[key]=db.prepare(`SELECT payload FROM ${table==='record'?'records':table==='task'?'tasks':table==='escalation'?'escalations':table==='run'?'runs':'audit'}`).all().map(x=>JSON.parse(x.payload));
  return {db,data,schemaVersion:1,audit(action,details){this.data.audit.unshift({id:randomUUID(),at:new Date().toISOString(),action,details});this.data.audit=this.data.audit.slice(0,500);},async save(){
    db.exec('BEGIN IMMEDIATE');
    try{
      for(const table of ['records','tasks','escalations','runs','audit']) db.exec(`DELETE FROM ${table}`);
      for(const r of this.data.records)db.prepare('INSERT INTO records(id,payload) VALUES(?,?)').run(r.id,JSON.stringify(r));
      for(const t of this.data.tasks)db.prepare('INSERT INTO tasks(id,patient_id,payload) VALUES(?,?,?)').run(t.id,t.patientId,JSON.stringify(t));
      for(const e of this.data.escalations)db.prepare('INSERT INTO escalations(id,patient_id,task_id,payload) VALUES(?,?,?,?)').run(e.id,e.patientId,e.taskId,JSON.stringify(e));
      for(const r of this.data.runs)db.prepare('INSERT INTO runs(id,patient_id,payload) VALUES(?,?,?)').run(r.id,r.patientId,JSON.stringify(r));
      for(const a of this.data.audit)db.prepare('INSERT INTO audit(id,at,action,payload) VALUES(?,?,?,?)').run(a.id,a.at,a.action,JSON.stringify(a));
      db.exec('COMMIT');for(const suffix of ['','-wal','-shm'])await chmod(`${file}${suffix}`,0o600).catch(()=>{});
    }catch(e){db.exec('ROLLBACK');throw e;}
  },close(){db.close();}};
}
