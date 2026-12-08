# MEDBRIDGE agent architecture

```mermaid
flowchart LR
  Patient --> Upload[Transient text upload]
  Upload --> Analyzer[Discharge Document Analyzer]
  Analyzer --> Review[Unverified extraction]
  Review --> Provenance[Local field evidence + contradiction scan]
  Provenance --> PatientCorrection[Patient reviews and corrects]
  PatientCorrection --> Doctor[Doctor resolves flags and verifies]
  Doctor --> SafetyGate{No pending ambiguity?}
  SafetyGate -->|No| Stop[No coordination; clinician review remains open]
  SafetyGate -->|Yes| Consent{Patient consent + approval}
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

## Run contract

- Extraction returns candidate facts only, marked unverified.
- The local synthetic flow stores evidence labels, source lines, field spans, and hashes only. It does not store source excerpts or discharge text.
- Unsupported fields/dates, conflicting dates/doses/intervals, uncertain wording, and patient edits stay pending until doctor resolution. Contradictory/ambiguous task candidates must be excluded from coordination; instructions are not rewritten.
- Patient review and correction must happen before clinician verification.
- Clinician verification is required before orchestration.
- Patient approval is required before task creation.
- Any changed patient field invalidates doctor approval; edits after a coordination run are rejected.
- Tools write to local SQLite only. They do not book appointments, contact a lab/pharmacy, or send a message.
- Each orchestration run has a fixed sequence and bounded input size. The trace records its plan, observations, input, tool calls, outputs, and result.
- The Safety and Escalation Agent creates a human follow-up item for tasks that are already overdue. It does not triage symptoms or recommend treatment.
