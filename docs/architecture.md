# MEDBRIDGE agent architecture

```mermaid
flowchart LR
  Patient --> Upload[Transient text upload]
  Upload --> Analyzer[Discharge Document Analyzer]
  Analyzer --> Review[Unverified extraction]
  Review --> PatientCorrection[Patient corrections]
  PatientCorrection --> Doctor[Doctor verifies]
  Doctor --> Consent{Patient consent + approval}
  Consent -->|Denied| Stop[No task side effect]
  Consent -->|Approved| Plan[Recovery Plan Coordinator]
  Plan --> Med[Medication Reminder Agent]
  Plan --> Appt[Appointment Coordinator]
  Plan --> Lab[Diagnostic Test Coordinator]
  Med --> Tool1[Tool: persist approved tasks]
  Appt --> Tool1
  Lab --> Tool1
  Tool1 --> SQLite[(SQLite + audit log)]
  SQLite --> Safety[Safety and Escalation Agent]
  Safety --> Tool2[Tool: flag missed follow-ups]
  Tool2 --> SQLite
  SQLite --> Views[Role-scoped patient / caregiver / partner views]
```

The same review/approval contract also has a separate Cloudflare adapter: Worker HTTP handler → Workers AI extraction and D1 persistence. Its D1 schema lives in `cloudflare/migrations/`; local development uses an isolated local D1 simulation. The original Node/SQLite/Ollama path remains unchanged.

## Run contract

- Extraction returns candidate facts only, marked unverified.
- Patient review and correction must happen before clinician verification.
- Clinician verification is required before orchestration.
- Patient approval is required before task creation.
- Tools write to local SQLite only. They do not book appointments, contact a lab/pharmacy, or send a message.
- Each orchestration run has a fixed sequence and bounded input size. The trace records its plan, observations, input, tool calls, outputs, and result.
- The Safety and Escalation Agent creates a human follow-up item for tasks that are already overdue. It does not triage symptoms or recommend treatment.
