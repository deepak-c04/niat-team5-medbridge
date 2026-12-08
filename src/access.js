export const DEMO_PATIENT_ID='synthetic-patient-001';
export const DEMO_DOCTOR_USERNAME='dr-lee';

export function doctorAssigned(record){
  return record?.assignedDoctorUsername===DEMO_DOCTOR_USERNAME||(!record?.assignedDoctorUsername&&record?.patientId===DEMO_PATIENT_ID);
}

export function recordInRoleScope(record,actor){
  if(actor==='patient')return record?.patientId===DEMO_PATIENT_ID;
  if(actor==='doctor')return doctorAssigned(record);
  if(actor==='caregiver')return record?.patientId===DEMO_PATIENT_ID&&record?.patientConsent===true&&record?.caregiverConsent===true;
  return true;
}
