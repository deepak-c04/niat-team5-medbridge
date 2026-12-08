# Medbridge — recovery coordination MVP

Medbridge helps a patient and care team organize the work that follows a hospital discharge. It extracts candidate instructions from a discharge summary, lets the patient correct them, requires a doctor to verify them, and queues coordination tasks only after patient approval.

> **Synthetic local demonstration only.** This prototype is not a clinical product. It does not diagnose, prescribe, change treatment, deliver clinical instructions, contact external organizations, or replace a clinician. Do not upload real patient information. The optional live AI path sends the supplied text to the configured model provider; the source text is never saved by this app. AI results remain unverified until reviewed.

## Problem and solution

Patients leave hospital with medicines, appointments, tests, and recovery instructions spread across paperwork and phone calls. Missed logistics can be hard for the patient, caregiver, and clinical team to spot. Medbridge gives those next steps one shared checklist and a visible audit trail. Specialist agents organize approved work; people retain control of clinical decisions and coordination consent.

## What works in this MVP

- Separate synthetic demo identities for patient, doctor, hospital administrator, caregiver, pharmacy, and diagnostic lab.
- Server-side password verification using scrypt hashes, opaque in-memory sessions, and HttpOnly/SameSite cookies. Production mode adds the Secure cookie flag. Demo users are created at server startup; separate ephemeral passwords and usernames are printed to the local server terminal at startup.
- Patient consent before upload, with a separate caregiver-consent choice. Caregiver views are filtered to explicitly consented cases. Partner roles see only medication or ordered diagnostic tasks.
- Plain-text (`.txt`) upload (40 KB max) and PDF (`.pdf`) upload (5 MB max), or a clearly identified synthetic sample. PDF conversion uses the optional configured Docling Serve endpoint and fails clearly if it is unavailable. Source text is processed in the request and not persisted. Upload and audit tests check for a unique source-text marker in SQLite.
- Real server-side JSON extraction through either an OpenAI-compatible API or the optional, loopback-only local Ollama adapter. Request text is capped, response size is capped, and all provider results stay unverified until patient/doctor review. Missing provider configuration returns HTTP 503.
- A separate, explicitly labeled **demo simulation** parser for the synthetic sample. It is not an AI result and remains unverified.
- Patient correction, doctor verification, then a distinct patient approval gate before task creation.
- Six named specialist agents, bounded to a small local workflow. Two actual persisted tools create coordination tasks and flag missed follow-ups. Every run records its plan, inputs, tool calls, outputs, and observations.
- Human-visible escalation for overdue work, partner-reported logistics problems, a checklist, audit log, and print/save-PDF report.
- SQLite schema migration v1 and transactional persistence for records, tasks, runs, escalations, and audit entries.
- Simple-language copy and a partial English/Telugu UI toggle.

No outbound appointment booking, pharmacy request, lab order, notification, or other external action is connected. The coordination tools update this local demo database only.

## Run locally

Requires Node.js 22.13+ with `node:sqlite` (tested on Node 24.22.0). The local app uses Node built-ins; the separate Cloudflare adapter adds its development CLI and Vite plugin as dev dependencies.

```sh
cd outputs/medbridge-mvp
npm test
npm start
```

Open <http://127.0.0.1:4173>. Use the role-specific one-time password printed in the server terminal. Usernames are `meera`, `dr-lee`, `admin`, `caregiver`, `pharmacy`, and `lab` (with a distinct password for each). The local database is created at `data/medbridge.sqlite`; set `MEDBRIDGE_DATA_FILE` to change it.

To use real local AI, start Ollama on this machine and select the installed model. The default endpoint is loopback-only (`127.0.0.1:11434`); the server rejects non-loopback Ollama URLs. This local provider does not need an API key:

```sh
MEDBRIDGE_AI_PROVIDER=ollama MEDBRIDGE_OLLAMA_MODEL=qwen3.5:9b npm start
```

The server talks to Ollama using a bounded `/api/chat` request. Uploaded text is sent only to the local loopback service and is never persisted by Medbridge. The UI identifies local inference as **LOCAL OLLAMA · LIVE AI**; every result remains **UNVERIFIED** until review. For a hosted OpenAI-compatible provider, use `OPENAI_API_KEY` on the server (optional `OPENAI_BASE_URL` and `OPENAI_MODEL`); the key is never returned to the browser. This checkout verified a real local inference using only the built-in synthetic summary. No hosted OpenAI credential is configured, Gemini support is not implemented, and Docling PDF conversion remains unconfigured without `DOCLING_URL`.

## Cloudflare Worker adapter

The optional `cloudflare/worker.js` keeps the same UI/API workflow while replacing the Node server with a Worker handler, file-backed SQLite with row-level D1 reads and writes, in-memory sessions with random opaque tokens hashed in D1, and local Ollama with the Workers AI binding. It uses a dedicated schema in `cloudflare/migrations/0001_medbridge.sql`; the D1 identifier in `cloudflare.config.ts` is a local-only placeholder and does not point at any existing project database. Per-role demo passwords come from the secret `MEDBRIDGE_DEMO_PASSWORDS_JSON`; no credentials are committed. For local `cf dev`, Workers AI is deliberately disabled and the UI's labeled `DEMO SIMULATION` path is available. The unit integration test injects a deterministic AI response only as a test double. A real Workers AI inference was not run because the connected Cloudflare account is not no-cost eligible.

Local Worker validation (does not create remote resources):

```sh
npm ci
cp cloudflare/.dev.vars.example .dev.vars
# Replace each role password with a distinct random value of at least 16 characters.
npm run cf:migrate:local
npm run cf:dev
```

The private `.dev.vars` file is ignored by Git; the checked-in `.dev.vars.example` contains placeholders only. The local D1 migration is stored under `.cloudflare/state`; local development disables AI so tests and the demo cannot call a hosted model.

**No hosted deployment is configured or claimed.** The connected Cloudflare account is not confirmed no-cost eligible, so this adapter was not deployed and no Cloudflare resource was created. To deploy later, first verify a no-cost account, create a dedicated Medbridge D1 there, replace the placeholder ID, apply the D1 migration, set the per-role password secret, explicitly enable `MEDBRIDGE_WORKERS_AI_ENABLED=true`, and then run the full remote workflow checks. Existing Workers/D1 resources from other projects must not be reused. Current documented free quotas include 100,000 Worker requests/day and 10 ms CPU per request, D1 5 million rows read/day, 100,000 rows written/day and 5 GB aggregate storage, and Workers AI 10,000 Neurons/day; limits are enforced and service can fail at quota. See [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), and [Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/).

## Demo flow

The [demo walkthrough](demo-walkthrough.mp4) shows a synthetic `.txt` upload analyzed through local Ollama, with the UI labeling the result **LOCAL OLLAMA · LIVE AI** and **UNVERIFIED**, followed by patient correction, doctor verification, patient-approved coordination, a consented caregiver view, the report, and the actual local tool trace. It contains synthetic data only. The separate **Run demo simulation** option is explicitly labeled and is not used for the submitted walkthrough.

1. Sign in as `meera`, confirm patient consent, then upload the included synthetic `.txt` discharge summary. Caregiver access is optional and separately consented.
2. Choose **Analyze with AI** when local Ollama is configured. The synthetic extraction is labeled `LOCAL OLLAMA · LIVE AI` and `UNVERIFIED`. The separate **Run demo simulation** button is a clearly labeled fallback and is not AI.
3. Correct any instruction or due date and save corrections.
4. Sign in as `dr-lee` using its role-specific ephemeral password and verify the plan.
5. Sign back in as `meera`, review the doctor-approved instructions, check the approval box, and choose **Approve & coordinate**.
6. Review the visible agent run trace, newly persisted checklist items, and missed follow-up escalation. Try the Pharmacy, Diagnostic lab, or Caregiver identities to see their restricted views.
7. Open **Care report** to print or save the coordination summary.

The synthetic sample includes a follow-up due date of 2026-12-07 so the safety workflow demonstrates a missed follow-up. It does not make a real appointment or contact a clinic.

## Agent architecture

The Cloudflare adapter runs the same approval gates and agent actions through a Worker and D1. The original local Node/SQLite implementation remains supported.

```mermaid
flowchart TD
    P[Patient uploads synthetic text] --> A[Discharge Document Analyzer]
    A --> U[Unverified structured extraction]
    U --> C[Patient reviews and corrects]
    C --> D[Doctor verifies]
    D --> G{Patient consent and task approval?}
    G -- No --> H[Wait; no tasks created]
    G -- Yes --> R[Recovery Plan Coordinator]
    R --> M[Medication Reminder Agent]
    R --> AP[Appointment Coordinator]
    R --> T[Diagnostic Test Coordinator]
    M --> X[SQLite coordination tasks]
    AP --> X
    T --> X
    X --> S[Safety and Escalation Agent]
    S --> E[Missed-task escalation + audit]
    X --> V[Patient / consented caregiver / scoped partner views]
    E --> V
```

The orchestration currently runs locally in a bounded sequence rather than delegating clinical decisions to a model. The real AI integration is limited to extraction. Agent names describe coordination roles; no agent is permitted to make a clinical decision.

## Access and data boundaries

| Role | Demo permissions |
|---|---|
| Patient | Upload synthetic text, correct extraction, consent to caregiver access, approve coordination, update checklist |
| Doctor | Review patient-corrected extraction and verify it; view coordination record |
| Hospital administrator | Oversight and audit view; no task mutation |
| Caregiver | Read consented case and checklist only |
| Pharmacy | Medication task view; can report a logistics problem |
| Diagnostic lab | Ordered test task view; can report a logistics problem |

SQLite persists structured extraction, consent flags, coordination state, and audit metadata on this machine. It does not persist the uploaded source text. Audit entries intentionally omit text and credentials. Authentication accounts and sessions are demo-only in-memory values; each role password is ephemeral per server run. This is not production identity management or a compliance claim.

## Checks

Run `npm test` from this directory. Tests cover auth failures and role boundaries, the full approval path, both AI provider configuration paths, loopback restrictions and response bounds, the no-source-retention invariant, SQLite migration/reopen/transaction rollback, actual tool outputs, and idempotent escalation. A separate real inference smoke with local `qwen3.5:9b` is documented above.

## Assigned repository research and reuse record

The following repositories were inspected on **8 December 2026**. The listed commit is the observed head of the default `main` branch. License evidence comes from GitHub repository metadata and the repository license file. Docling Serve request and response fields were checked against the [official Docling REST API guide](https://github.com/docling-project/docling/blob/main/docs/usage/api_server/rest_api.md): multipart `files`, `/v1/convert/file`, and the `document.md_content` response. Their APIs and implementation patterns informed the design; **no source code was copied** and no other NIAT team's implementation was imported.

| Repository | Default branch head | License evidence | Relevant API / pattern reviewed | Use in this MVP |
|---|---|---|---|---|
| [medplum/medplum](https://github.com/medplum/medplum) | `c703b3d21dcca6e5fb1f9446a0a57fce8f1239fb` | [Apache-2.0](https://github.com/medplum/medplum/blob/main/LICENSE.txt) | FHIR API/SDK, SMART-on-FHIR / OAuth permissions, server-side Bots, healthcare React components (README) | Used as standards/security reference only; no FHIR server or SDK copied or connected |
| [langchain-ai/langgraphjs](https://github.com/langchain-ai/langgraphjs) | `8169e17b2b598ff0de7820fefc0ff379c067e49e` | [MIT](https://github.com/langchain-ai/langgraphjs/blob/main/LICENSE) | Stateful graph orchestration, nodes/edges, interrupts and checkpointing (README/docs) | Used as orchestration design reference only; local bounded runner is original and does not import LangGraph |
| [docling-project/docling](https://github.com/docling-project/docling) | `dd1a6ec60074bfedc70b6abf484896bcfc1ae85d` | [MIT](https://github.com/docling-project/docling/blob/main/LICENSE) | Document conversion and structured extraction for PDF and office files (README/docs) | Reviewed as a future document parsing option; this MVP uses the Docling Serve REST API as an optional configured PDF conversion integration; no upstream code is copied |
| [assistant-ui/assistant-ui](https://github.com/assistant-ui/assistant-ui) | `d74241ac6a5d2aa628864353f42e04803993c808` | [MIT](https://github.com/assistant-ui/assistant-ui/blob/main/LICENSE) | React assistant runtime, thread and tool-call rendering (README/docs) | Used as trace-visibility reference only; this MVP is vanilla HTML/CSS/JS and imports no assistant-ui package |

Full upstream source is available at the links above; no upstream files or licensed code snippets are included in this deliverable. Attribution links are provided for the reviewed projects.
