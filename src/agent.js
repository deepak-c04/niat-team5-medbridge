import { randomUUID } from 'node:crypto';

export const specialists = [
  'Discharge Document Analyzer',
  'Recovery Plan Coordinator',
  'Medication Reminder Agent',
  'Appointment Coordinator',
  'Diagnostic Test Coordinator',
  'Safety and Escalation Agent',
];

const unsafe = /\bdiagnos(e|is|ed)\b|prescrib|change (the )?(dose|medication|treatment)|stop taking|start taking/i;

export function createTools(store, now = () => new Date().toISOString()) {
  return {
    async createCoordinationTasks({ patientId, instructions, patientApproved }) {
      if (!patientApproved) throw new Error('Patient approval is required before coordinating tasks.');
      const approved = (instructions ?? []).filter(x => ['medication','appointment','diagnostic','recovery'].includes(x.type));
      const tasks = approved.map(item => ({
        id: randomUUID(), patientId, type:item.type, title:item.title, due:item.due || 'Date not specified',
        status:'outstanding', source:'clinician-approved discharge plan', createdAt:now(),
      }));
      store.data.tasks.push(...tasks);
      store.audit('agent.tool.createCoordinationTasks', {patientId, taskIds:tasks.map(x=>x.id), count:tasks.length});
      await store.save();
      return tasks;
    },
    async flagMissedFollowups({ patientId }) {
      const overdue = store.data.tasks.filter(t=>t.patientId===patientId && t.status==='missed');
      const escalations=overdue.map(task=>{
        const e={id:randomUUID(), patientId, taskId:task.id, message:`Follow-up missed: ${task.title}. Please contact your care team.`, status:'open', createdAt:now()};
        if(!store.data.escalations.some(x=>x.taskId===task.id && x.status==='open')) store.data.escalations.push(e);
        return e;
      });
      store.audit('agent.tool.flagMissedFollowups', {patientId, count:overdue.length});
      await store.save();
      return escalations;
    },
  };
}

export async function runOrchestrator(store, {patientId, actor, patientApproved}) {
  const run={id:randomUUID(), patientId, startedAt:new Date().toISOString(), status:'running', trace:[]};
  const observe=(agent, phase, detail)=>run.trace.push({at:new Date().toISOString(), agent, phase, detail});
  observe('Recovery Plan Coordinator','plan','Check clinician verification and patient consent; then queue only patient-approved coordination tasks.');
  const record=store.data.records.find(x=>x.id===patientId);
  if(!record?.doctorApproved) throw new Error('A doctor must verify the extraction first.');
  if(!record.patientConsent) throw new Error('Patient consent is required.');
  if(!record.hostedSampleOnly&&!record.extraction?.provenance?.version) throw new Error('Field provenance is missing; re-upload and review this synthetic document.');
  if(!record.safetyReview||record.safetyReview.status!=='clear'||record.safetyReview.required) throw new Error('Provenance or ambiguity review is pending; clinician review is required before coordination.');
  const candidatePlan=record.correctedInstructions ?? record.extraction?.instructions ?? [];
  const excluded=new Set(record.excludedInstructionIndexes||[]);
  const plan=candidatePlan.filter((_,index)=>!excluded.has(index));
  if(plan.some(x=>unsafe.test(x.title))) throw new Error('Plan contains a prohibited clinical action and needs clinician review.');
  observe('Medication Reminder Agent','observation',`${plan.filter(x=>x.type==='medication').length} clinician-approved medication reminder(s) found. No dose advice is generated.`);
  observe('Appointment Coordinator','observation',`${plan.filter(x=>x.type==='appointment').length} follow-up appointment(s) found.`);
  observe('Diagnostic Test Coordinator','observation',`${plan.filter(x=>x.type==='diagnostic').length} diagnostic follow-up(s) found.`);
  observe('Recovery Plan Coordinator','input',{patientApproved, instructionCount:plan.length, actor});
  observe('Recovery Plan Coordinator','tool_call',{tool:'createCoordinationTasks', input:{patientId, instructionCount:plan.length, patientApproved}});
  const tasks=await createTools(store).createCoordinationTasks({patientId,instructions:plan,patientApproved});
  observe('Recovery Plan Coordinator','tool_output',{created:tasks.length, taskIds:tasks.map(t=>t.id)});
  const now = Date.now();
  for (const task of store.data.tasks.filter(t=>t.patientId===patientId&&t.status==='outstanding')) {
    if(task.due && !Number.isNaN(Date.parse(task.due)) && Date.parse(task.due)<now) task.status='missed';
  }
  observe('Safety and Escalation Agent','observation',`${store.data.tasks.filter(t=>t.patientId===patientId&&t.status==='missed').length} missed follow-up(s) detected.`);
  observe('Safety and Escalation Agent','tool_call',{tool:'flagMissedFollowups', input:{patientId}});
  const escalations=await createTools(store).flagMissedFollowups({patientId});
  observe('Safety and Escalation Agent','tool_output',{openEscalations:escalations.length});
  run.status='completed'; run.finishedAt=new Date().toISOString();
  store.data.runs.unshift(run); store.audit('agent.run.completed',{patientId,runId:run.id,taskCount:tasks.length}); await store.save();
  return {run,tasks,escalations};
}
