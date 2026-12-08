import test from 'node:test';
import assert from 'node:assert/strict';
import {makeDemoAccounts,verifyLogin} from '../src/auth.js';
test('separate demo identities authenticate to server-defined roles',()=>{const {accounts,password}=makeDemoAccounts('test-only-passphrase');assert.equal(verifyLogin(accounts,'meera',password),'patient');assert.equal(verifyLogin(accounts,'dr-lee',password),'doctor');});
test('invalid credentials and client-selected role claims are rejected',()=>{const {accounts}=makeDemoAccounts('test-only-passphrase');assert.equal(verifyLogin(accounts,'meera','wrong'),null);assert.equal(verifyLogin(accounts,'patient','test-only-passphrase'),null);assert.equal(verifyLogin(accounts,'admin','patient'),null);});
