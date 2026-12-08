import { neon } from '@neondatabase/serverless';

export const EMPTY_STATE = Object.freeze({records:[],tasks:[],escalations:[],runs:[],audit:[]});

export function createNeonDatabase({databaseUrl=process.env.DATABASE_URL, clientFactory=neon}={}) {
  if (!databaseUrl) throw Object.assign(new Error('Hosted storage is not configured. Set DATABASE_URL.'), {status:503});
  const sql = clientFactory(databaseUrl);
  let ready;
  async function migrate() {
    if (!ready) {
      const attempt=(async()=>{
      const statements = [
        sql`CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
        sql`CREATE TABLE IF NOT EXISTS medbridge_state(id SMALLINT PRIMARY KEY CHECK(id=1), revision BIGINT NOT NULL DEFAULT 0, payload JSONB NOT NULL)`,
        sql`INSERT INTO medbridge_state(id,revision,payload) VALUES(1,0,'{"records":[],"tasks":[],"escalations":[],"runs":[],"audit":[]}'::jsonb) ON CONFLICT(id) DO NOTHING`,
        sql`CREATE TABLE IF NOT EXISTS auth_sessions(token_hash TEXT PRIMARY KEY, actor TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
        sql`CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions(expires_at)`,
        sql`CREATE TABLE IF NOT EXISTS ai_rate_limits(bucket TEXT NOT NULL, rate_key TEXT NOT NULL, window_start TIMESTAMPTZ NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(bucket,rate_key))`,
        sql`INSERT INTO schema_migrations(version) VALUES(1) ON CONFLICT(version) DO NOTHING`,
      ];
      await sql.transaction(statements);
      })();
      ready=attempt.catch(error=>{ready=undefined;throw error;});
    }
    await ready;
  }
  return {
    sql,
    async migrate(){await migrate();return 1;},
    async loadState(){await migrate();const rows=await sql`SELECT revision,payload FROM medbridge_state WHERE id=1`;if(!rows.length)throw new Error('MedBridge database state row is missing.');return {revision:Number(rows[0].revision),data:rows[0].payload};},
    async saveState(revision,data){await migrate();const rows=await sql`UPDATE medbridge_state SET payload=${JSON.stringify(data)}::jsonb, revision=revision+1 WHERE id=1 AND revision=${revision} RETURNING revision`;if(!rows.length)throw Object.assign(new Error('Another request changed this synthetic case. Reload and retry.'),{status:409});return Number(rows[0].revision);},
    async createSession(tokenHash,actor,expiresAt){await migrate();await sql`INSERT INTO auth_sessions(token_hash,actor,expires_at) VALUES(${tokenHash},${actor},${expiresAt})`;},
    async getSession(tokenHash){await migrate();const rows=await sql`SELECT actor,expires_at FROM auth_sessions WHERE token_hash=${tokenHash} AND expires_at>now()`;return rows[0]||null;},
    async deleteSession(tokenHash){await migrate();await sql`DELETE FROM auth_sessions WHERE token_hash=${tokenHash}`;},
    async allowAI(actor,now=new Date()){
      await migrate();
      const day=now.toISOString().slice(0,10),hour=now.toISOString().slice(0,13);
      await sql`DELETE FROM ai_rate_limits WHERE window_start<${new Date(now.getTime()-48*60*60*1000)}`;
      const global=await sql`INSERT INTO ai_rate_limits(bucket,rate_key,window_start,count) VALUES('global-day',${day},${now},1) ON CONFLICT(bucket,rate_key) DO UPDATE SET count=ai_rate_limits.count+1 RETURNING count`;
      if(Number(global[0].count)>30)return false;
      const perActor=await sql`INSERT INTO ai_rate_limits(bucket,rate_key,window_start,count) VALUES('actor-hour',${`${actor}:${hour}`},${now},1) ON CONFLICT(bucket,rate_key) DO UPDATE SET count=ai_rate_limits.count+1 RETURNING count`;
      return Number(perActor[0].count)<=3;
    },
  };
}
