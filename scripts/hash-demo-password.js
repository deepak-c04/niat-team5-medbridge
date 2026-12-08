import {randomBytes,scryptSync} from 'node:crypto';
const username=process.argv[2];
const allowed=new Set(['meera','dr-lee','admin','caregiver','pharmacy','lab']);
if(!allowed.has(username)){console.error('Usage: node scripts/hash-demo-password.js <meera|dr-lee|admin|caregiver|pharmacy|lab>');process.exit(2);}
if(!process.stdin.isTTY||!process.stdout.isTTY){console.error('Run in an interactive terminal so the password can be entered without echo.');process.exit(2);}
const salt=randomBytes(16),chars=[];process.stdout.write(`Password for ${username} (hidden): `);process.stdin.setRawMode(true);process.stdin.resume();
process.stdin.on('data',chunk=>{for(const byte of chunk){if(byte===3){process.stdout.write('\n');process.exit(130);}if(byte===13||byte===10){process.stdin.setRawMode(false);process.stdin.pause();const hash=scryptSync(Buffer.from(chars),salt,64).toString('hex');process.stdout.write(`\n${JSON.stringify({[username]:`scrypt$${salt.toString('base64url')}$${hash}`})}\n`);process.exit(0);}if(byte===127||byte===8)chars.pop();else chars.push(byte);}});
