import test from 'node:test';
import assert from 'node:assert/strict';
import {doctorAssigned,recordInRoleScope,DEMO_PATIENT_ID,DEMO_DOCTOR_USERNAME} from '../src/access.js';

test('synthetic patient and doctor scopes allow only the fixed demo care-team pairing',()=>{
  const assigned={id:'case-1',patientId:DEMO_PATIENT_ID,assignedDoctorUsername:DEMO_DOCTOR_USERNAME,patientConsent:true,caregiverConsent:true};
  const other={id:'case-2',patientId:'synthetic-patient-002',assignedDoctorUsername:'dr-other',patientConsent:true,caregiverConsent:true};
  assert.equal(doctorAssigned(assigned),true);
  assert.equal(recordInRoleScope(assigned,'patient'),true);
  assert.equal(recordInRoleScope(assigned,'doctor'),true);
  assert.equal(recordInRoleScope(other,'patient'),false);
  assert.equal(recordInRoleScope(other,'doctor'),false);
});

test('legacy synthetic case stays assigned to Dr. Lee and caregiver consent gates visibility',()=>{
  const legacy={id:'legacy',patientId:DEMO_PATIENT_ID,patientConsent:true,caregiverConsent:false};
  assert.equal(doctorAssigned(legacy),true);
  assert.equal(recordInRoleScope(legacy,'doctor'),true);
  assert.equal(recordInRoleScope(legacy,'caregiver'),false);
  legacy.caregiverConsent=true;
  assert.equal(recordInRoleScope(legacy,'caregiver'),true);
});
