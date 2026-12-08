import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
export const ROLES=['patient','doctor','hospital-admin','caregiver','pharmacy','diagnostic-lab'];
export const USERNAMES={patient:'meera',doctor:'dr-lee','hospital-admin':'admin',caregiver:'caregiver',pharmacy:'pharmacy','diagnostic-lab':'lab'};
export function makeDemoAccounts(sharedPassword=null){
 const accounts=new Map(),passwords={};for(const [role,username] of Object.entries(USERNAMES)){const password=sharedPassword??randomBytes(12).toString('base64url');passwords[role]=password;const salt=randomBytes(16);accounts.set(username,{role,salt,hash:scryptSync(password,salt,64)});}
 return {accounts,password:passwords.patient,passwords};
}
export function verifyLogin(accounts,username,password){const account=accounts.get(String(username||''));if(!account)return null;const candidate=scryptSync(String(password||''),account.salt,64);return timingSafeEqual(account.hash,candidate)?account.role:null;}
