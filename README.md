# Medbridge — recovery coordination MVP

After hospital discharge, patients can lose track of medicines, follow-up visits, tests, and caregiver updates.
MedBridge turns a synthetic discharge summary into reviewable coordination tasks, only after patient correction, doctor verification, and separate patient approval.

> **Synthetic demonstration only.** The deployed workflow uses deterministic simulation; the local Ollama path is the verified live-AI demo. This prototype is not a clinical product: it does not diagnose, prescribe, change treatment, deliver clinical instructions, contact external organizations, or replace a clinician. Do not enter real patient information. Live AI sends supplied text to its configured model provider; source text is not saved by this app. AI results remain unverified until reviewed.

## Problem and solution

Patients leave hospital with medicines, appointments, tests, and recovery instructions spread across paperwork and phone calls. Missed logistics can be hard for the patient, caregiver, and clinical team to spot. Medbridge gives those next steps one shared checklist and a visible audit trail. Specialist agents organize approved work; people retain control of clinical decisions and coordination consent.

## What works in this MVP

- Separate synthetic demo identities for patient, doctor, hospital administrator, caregiver, pharmacy, and diagnostic lab.
- The demo explicitly pairs the only patient identity, Meera (`meera`, MB-2048), with Dr. Lee (`dr-lee`). The doctor sees **1 assigned synthetic patient**; patient and doctor API views are restricted to that pairing. This is a fixed demo relationship, not a clinic roster or real assignment workflow.
- Server-side password verification using scrypt hashes, opaque in-memory sessions, and HttpOnly/SameSite cookies. Production mode adds the Secure cookie flag. Demo users are created at server startup; separate ephemeral passwords and usernames are printed to the local server terminal at startup.
- Patient consent before upload, with a separate caregiver-consent choice. Caregiver views are filtered to explicitly consented cases. Partner roles see only medication or ordered diagnostic tasks.
- Plain-text (`.txt`) upload (40 KB max) and PDF (`.pdf`) upload (5 MB max), or a clearly identified synthetic sample. PDF conversion uses the optional configured Docling Serve endpoint and fails clearly if it is unavailable. Source text is processed in the request and not persisted. Upload and audit tests check for a unique source-text marker in SQLite.
- Real server-side JSON extraction through either an OpenAI-compatible API or the optional, loopback-only local Ollama adapter. Request text is capped, response size is capped, and all provider results stay unverified until patient/doctor review. Missing provider configuration returns HTTP 503.
- A separate, explicitly labeled **demo simulation** parser for the synthetic sample. It is not an AI result and remains unverified.
- Field-level provenance for the local synthetic flow: source label, line number, character span, and SHA-256 line/source digests. The application stores no source excerpts or discharge text; unsupported fields, conflicting dates/doses/intervals, uncertain wording, and patient-edited fields require explicit doctor review before coordination.
- Patient correction, doctor verification (including explicit acknowledgment of every safety-review flag), then a distinct patient approval gate before task creation. A plan edit invalidates the previous doctor approval; edits after a coordination run are rejected.
- Six named specialist agents, bounded to a small local workflow. Two actual persisted tools create coordination tasks and flag missed follow-ups. Every run records its plan, inputs, tool calls, outputs, and observations.
- Human-visible escalation for overdue work, partner-reported logistics problems, a checklist, audit log, and print/save-PDF report.
- SQLite schema migration v1 and transactional persistence for records, tasks, runs, escalations, and audit entries.
- Simple-language copy and a partial English/Telugu UI toggle.

No outbound appointment booking, pharmacy request, lab order, notification, or other external action is connected. The coordination tools update this local demo database only.

## Run locally

Requires Node.js 22.13+ with `node:sqlite` (tested on Node 24.22.0). The hosted deployment adapter uses the dependencies listed in `package.json`; the local demo continues to use SQLite and local provider configuration.

```sh
npm ci
npm test
npm start
```

Open <http://127.0.0.1:4173>. Use the role-specific one-time password printed in the server terminal. Usernames are `meera`, `dr-lee`, `admin`, `caregiver`, `pharmacy`, and `lab` (with a distinct password for each). The local database is created at `data/medbridge.sqlite`; set `MEDBRIDGE_DATA_FILE` to change it.

### FastAPI + React local mode

An alternate local interface is available in [`fastapi-react/`](fastapi-react/). It uses a React/Vite responsive UI served by FastAPI. FastAPI is the same-origin API gateway and local static server; it starts the existing guarded Node workflow API on loopback, so authentication, SQLite persistence, consent checks, clinician verification, patient approval, and agent tools keep one implementation. This is a hybrid local setup, not a port of the workflow engine to Python. The FastAPI process must not be exposed directly to the public internet.

Build the React UI, then start FastAPI from the repository root:

```sh
cd fastapi-react
npm ci
npm run build
cd ..
python3 -m venv fastapi-react/.venv
source fastapi-react/.venv/bin/activate
pip install -r fastapi-react/requirements.txt
uvicorn app:app --app-dir fastapi-react --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000>. FastAPI waits for the Node workflow service to answer its protected state route before becoming ready; `/api/health` returns 503 while that dependency is unavailable. The gateway streams and bounds request bodies to 7 MB before forwarding. The Node service runs on `127.0.0.1:4174` and prints the synthetic one-time login credentials to its terminal. For frontend development, run `npm run dev` from `fastapi-react/` in a second terminal and open <http://127.0.0.1:5173>; Vite proxies same-origin `/api` requests to FastAPI. If `MEDBRIDGE_AI_PROVIDER=ollama` is set, the React UI uses the existing loopback-only Ollama extraction path; otherwise it labels and uses the deterministic demo simulation. The React entry currently offers only the included synthetic text fixture and no PDF or arbitrary document upload. This React/FastAPI variant remains local-only; the Vercel production alias serves the original `public/` UI and Node function adapter.

Gateway regression checks run with `python3 -m unittest discover -s fastapi-react -p 'test_*.py' -v`. For an actual UI check of every fixed demo role, run `npm run qa:roles` in `fastapi-react/`; it builds the React app, starts a fresh loopback-only FastAPI→Node stack with a temporary SQLite database, and tests all six roles, scoped state/report access, refresh persistence, logout/401, caregiver grant/revoke, partner issue reporting, and completion denial. Credentials stay in process and are never printed. The local end-to-end smoke uses deterministic simulation and synthetic data only; no hosted service or model request is made. This is a single-page interface at `/`, not a multi-page site.

To use real local AI, start Ollama on this machine and select the installed model. The default endpoint is loopback-only (`127.0.0.1:11434`); the server rejects non-loopback Ollama URLs. This local provider does not need an API key:

```sh
MEDBRIDGE_AI_PROVIDER=ollama MEDBRIDGE_OLLAMA_MODEL=qwen3.5:9b npm start
```

The server talks to Ollama using a bounded `/api/chat` request. Uploaded text is sent only to the local loopback service and is never persisted by Medbridge. The UI identifies local inference as **LOCAL OLLAMA · LIVE AI**; every result remains **UNVERIFIED** until review. For a hosted OpenAI-compatible provider, use `OPENAI_API_KEY` on the server (optional `OPENAI_BASE_URL` and `OPENAI_MODEL`); the key is never returned to the browser. Local inference evidence from 8 Dec 2026: Ollama **0.40.16** ran `qwen3.5:9b` (model ID `d63f830f28d5`, 7.6 GB). The isolated browser run uploaded the synthetic `.txt`; a read-only inspection of its temporary SQLite database showed `mode=live-ai-ollama`, `verification=unverified`, 4 extracted instructions, provenance version 1, one patient-edit review issue, one doctor approval, one coordination run, 4 tasks, and one open escalation. The stored records did not contain the discharge text. No hosted OpenAI credential is configured, Gemini support is not implemented, and Docling PDF conversion remains unconfigured without `DOCLING_URL`.

Cloudflare Workers + D1 + Workers AI is not deployed. A port remains necessary because Cloudflare documents `node:sqlite` as a nonfunctional stub, while the local app uses file-backed SQLite and a `node:http` server entry point. The deployed Vercel + Neon adapter is described above. A Worker port would need to replace SQLite with D1, adapt request handling, and pass the same auth, consent, source-retention, approval-gate, and end-to-end checks.

The Cloudflare Workers/D1 assessment remains separate from this branch; this implementation did not re-enable Cloudflare or modify its deployment state.

## Vercel + Neon hosted deployment

The deployed production alias is <https://medbridge-niat.vercel.app> (Vercel Hobby, production build `FgYN4tuPyvTZRuMki7Bkey8ykVef`). The repository root is the project root, Framework preset is Other, and static assets come from `public/`. The public production alias is anonymous-accessible; previews and deployment-specific URLs remain protected by free Standard Protection. The local Node/SQLite/Ollama demo remains available separately.

Persistence uses a temporary Claimable Neon Postgres database, provisioned on 2026-12-08 without an account or payment details. It expires **2026-12-11 14:14:44 UTC (19:44:44 IST)** unless the owner claims it, and its current cap is 100 MB storage / 1 GB transfer. Its connection and claim URL are kept only in ignored local `.env.local`; neither value is in Git or chat. The project owner can claim it before expiry if they want persistence to continue. No billing or paid plan was enabled.

The adapter implements patient correction → doctor verification → separate patient approval → coordination tasks, with server-side hashed-password sessions, consent-filtered caregiver state, partner task scopes, audit metadata, reports, orchestration trace, and persistent tool outputs. Idempotent schema initialization runs transactionally on first API use; revision checks turn concurrent full-state write conflicts into HTTP 409 rather than overwriting newer data.

### Deployment manifest

- Vercel project root: repository root (`/`).
- Framework preset: **Other**; output directory: `public` (declared in `vercel.json`).
- Runtime: Twelve explicit Vercel Node.js Functions under `api/`—one per API route, including caregiver-consent revocation—sharing `src/vercel-entry.js`, each with a 45-second maximum. This uses the documented [12-function Hobby cap](https://vercel.com/docs/functions/runtimes); do not add another endpoint without rechecking the account limit.
- Required server-only variables: `DATABASE_URL` from Neon Claimable Postgres (current temporary instance) or an owner-managed Neon Free project, and `MEDBRIDGE_DEMO_PASSWORD_HASHES` (JSON object of demo usernames to `scrypt$<base64url salt>$<128-char hex hash>` values). Never set these as client-exposed `NEXT_PUBLIC_*` variables.
- Reviewer logins: `meera` (patient), `dr-lee` (doctor), `admin` (hospital admin), `caregiver`, `pharmacy`, and `lab` (diagnostic lab). The shared demo password is **`123`**. This public credential is for the synthetic demo only; never reuse it for confidential or real patient data.
- To create different passwords, run `node scripts/hash-demo-password.js <username>` in an interactive terminal and enter the password at the hidden prompt. Combine the resulting scrypt hashes into the server-only variable.
- Production `DATABASE_URL` and `MEDBRIDGE_DEMO_PASSWORD_HASHES` are configured as hidden Vercel Secrets. The database connection remains ignored and permission-restricted locally. The demo password is intentionally public for reviewer access.
- Hosted AI accepts only the exact included synthetic fixture after patient consent. It is pinned to `nvidia/nemotron-3.5-lightning-free`, NVIDIA-only, with no provider/model fallback; the visible UI disclosure says the provider logs prompts and outputs and forbids real/personal/confidential/sensitive content. Two live fixture-only attempts returned HTTP 502 and did not fall back; no hosted AI result was produced. Use the clearly labeled `DEMO SIMULATION` for the hosted workflow or the separate local Ollama path for live AI.

### Hosted AI and privacy boundary

`POST /api/extract` requires a patient session, a consented hosted-sample record, the exact built-in fixture, and a body containing only `recordId` and `text`; any other text or extra field is rejected before the model call. The Neon-backed limiter allows at most 3 hosted inference attempts per role per hour and 30 total per day. Requests use Vercel OIDC, NVIDIA-only routing, bounded input/output, strict grounding/schema checks, and source-line provenance. The provider logs prompts and outputs, so this route is synthetic-demo-only. In the live deployment smoke, two fixture-only inference calls returned the adapter's fail-closed 502; no fallback occurred. Do not describe hosted inference as verified. The deterministic parser remains labeled `DEMO SIMULATION`; hosted PDF parsing is disabled.

Live hosted API verification used only the bundled fictional fixture: anonymous state returned 401; consented upload, deterministic extraction, patient correction, doctor verification, separate patient approval, and four persisted tasks passed. Patient/doctor/admin reports returned 200; pharmacy and lab remained task-scoped; partner task completion returned 403; caregiver consent revocation returned 200 and removed all caregiver-visible records/tasks. The exact source summary was absent from persisted records. The hosted sample endpoint does not implement every local provenance/review feature. The local Ollama workflow remains the verified live-AI path.

The app is synthetic-only and does not book or contact pharmacies, labs, clinics, or caregivers. The temporary database is disposable and expires as stated above. Keep production inputs synthetic until a privacy-reviewed provider and durable owner-managed database are configured.

## Demo flow

The left-sidebar **✓ Recovery plan** button scrolls to the recovery checklist; **✳ Agent activity** opens the latest trace, and **▤ Care report** opens the report. The patient and doctor views share the same page layout but show separate role-scoped content. In this MVP, `meera` and `dr-lee` are the one explicit fictional patient-doctor pairing; there is no general patient roster or real clinician assignment.

The primary [3:29 React + FastAPI browser walkthrough](demo-walkthrough-fastapi-react.mp4) shows the current UI using the bundled fictional text, clearly labeled deterministic simulation, patient correction, doctor verification, separate patient approval, local coordination tools/tasks/trace/report, and consent-limited caregiver view. It is H.264, 1440×900 at 25 fps, 2,411,308 bytes, and fully decodes. The [4:06 local Ollama alternate](demo-walkthrough.mp4) separately demonstrates synthetic live local AI, field provenance, and **UNVERIFIED** status; it is not evidence of hosted inference. The older desktop capture remains [historical footage](demo-walkthrough-historical.mp4).

### Video narration script (about 4 minutes)

Use the public site at <https://medbridge-niat.vercel.app>. The six synthetic reviewer accounts share password `123`; type it without reading it aloud. Keep the walkthrough on the fictional sample only.

**0:00–0:25 — The problem and approach**

“After a hospital stay, patients may have medicines, follow-up visits, tests, and recovery steps scattered across paperwork and calls. MedBridge brings those next steps into one shared coordination view. It does not make clinical decisions: the patient reviews the extraction, a doctor verifies it, and the patient separately approves coordination.”

**0:25–0:55 — Patient starts a synthetic case**

“I’m signing in as Meera, our synthetic patient. I’ll use the built-in fictional discharge summary and consent to process it. Caregiver access is a separate permission that the patient can revoke.”

Choose the built-in sample and the clearly labeled **DEMO SIMULATION** option. Do not select **Analyze with AI** for this hosted walkthrough.

**0:55–1:25 — Review the extraction**

“The app has organized candidate instructions into medication, appointment, test, and recovery items. They are marked **UNVERIFIED**. This hosted demo is using deterministic simulation; the hosted live-AI route is currently unavailable and fails closed. Nothing here is a diagnosis or a new treatment recommendation.”

Point to the unverified label, correct one field as the patient, and save.

**1:25–2:10 — Doctor verifies**

“Now I’m switching to Dr. Lee. The doctor checks the patient-reviewed plan and verifies it. This approval is a separate role and step; the patient cannot grant it to themselves.”

Verify the plan in the doctor view. If the demo case presents a review issue, resolve or exclude it before verifying.

**2:10–2:50 — Patient separately approves coordination**

“Back as Meera, I can review the doctor-verified plan. Doctor verification alone does not create coordination tasks. I give a separate patient approval to create them.”

Approve coordination and run the coordination action once.

**2:50–3:35 — Tasks, trace, and report**

“Here are the resulting coordination tasks and the run trace, which shows the plan, tool calls, outputs, and observations. The report makes outstanding or missed follow-ups visible to authorized users. These actions update the demo only; MedBridge does not book an appointment, send a pharmacy request, or place a lab order.”

Show the task list, trace, and recovery report.

**3:35–4:15 — Caregiver consent and close**

“Meera can allow a caregiver to see the consented case, then revoke that access. The caregiver view is limited to what the patient authorized. MedBridge keeps the patient, doctor, and caregiver in control of their parts of the handoff.”

Show caregiver access, then return to the patient and revoke it if time permits. Close with: “This is a synthetic coordination prototype. Its hosted workflow is a demo simulation, and it has no external clinical or booking integrations.”

1. Sign in as `meera`, consent to the synthetic case (and caregiver visibility if desired), upload the included `.txt`, and choose **Analyze with AI** with Ollama active. Confirm **LOCAL OLLAMA · LIVE AI** and **UNVERIFIED**.
2. Expand **Evidence & provenance** to inspect the label, source line, field spans, and hash-only evidence. No discharge source text is retained.
3. Review/correct the fields as the patient and save. Any changed item is marked for a doctor to compare to the original.
4. Sign in as `dr-lee`. Inspect each issue against the source document, record a resolution, then verify the plan. Unresolved issues are rejected; ambiguous or conflicting tasks must be excluded.
5. Sign back in as `meera`; review the doctor-approved plan, separately approve coordination, and create the local tasks.
6. Show the actual agent tool trace, open task list, and missed follow-up escalation; then switch to the consented caregiver and open the report.
7. To rehearse contradiction handling, use a synthetic fixture with two dates or two medication amounts on one labeled source line; verify the `CLINICIAN REVIEW REQUIRED` gate, doctor resolution requirement, and that coordination stays blocked until review.

The synthetic sample includes a follow-up due date of 2026-12-07 so the safety workflow demonstrates a missed follow-up. It does not make a real appointment or contact a clinic.

## Agent architecture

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
| Doctor | Review patient-corrected extraction and verify it for the assigned synthetic patient (Meera only in this demo); view that patient’s coordination record |
| Hospital administrator | Oversight and audit view; no task mutation |
| Caregiver | Read consented case and checklist only |
| Pharmacy | Medication task view; can report a logistics problem |
| Diagnostic lab | Ordered test task view; can report a logistics problem |

SQLite persists structured extraction, consent flags, coordination state, and audit metadata on this machine. It does not persist the uploaded source text. Audit entries intentionally omit text and credentials. Authentication accounts and sessions are demo-only in-memory values; each role password is ephemeral per server run. This is not production identity management or a compliance claim.

## Checks

The current source passes 36/36 Node tests, including fixed patient/doctor access scope and legacy assignment compatibility. Hosted inference remains unverified against a live provider. The walkthrough was captured at `9298f942c664284b4c90c3967ec5ea21bd897fa7` and remains synthetic/local-only.

Run `npm ci`, `npm test`, and `npm run build` from this directory. Tests cover local auth/approval gates, synthetic provenance and adversarial contradictions, source-digest matching, stale-approval invalidation, hosted no-network inference adapter behavior, role/consent workflow, quota/error behavior, Neon migration initialization and rollback, revision conflicts, source non-retention, and escalation idempotency. The manifest check does not claim a hosted deployment. A separate local Ollama inference smoke with synthetic data is documented above. Full QA results and unimplemented boundaries are in [SUBMISSION.md](SUBMISSION.md).

## Assigned repository research and reuse record

The following repositories were inspected on **8 December 2026**. The listed commit is the observed head of the default `main` branch. License evidence comes from GitHub repository metadata and the repository license file. Docling Serve request and response fields were checked against the [official Docling REST API guide](https://github.com/docling-project/docling/blob/main/docs/usage/api_server/rest_api.md): multipart `files`, `/v1/convert/file`, and the `document.md_content` response. Their APIs and implementation patterns informed the design; **no source code was copied** and no other NIAT team's implementation was imported.

| Repository | Default branch head | License evidence | Relevant API / pattern reviewed | Use in this MVP |
|---|---|---|---|---|
| [medplum/medplum](https://github.com/medplum/medplum) | `c703b3d21dcca6e5fb1f9446a0a57fce8f1239fb` | [Apache-2.0](https://github.com/medplum/medplum/blob/main/LICENSE.txt) | FHIR API/SDK, SMART-on-FHIR / OAuth permissions, server-side Bots, healthcare React components (README) | Used as standards/security reference only; no FHIR server or SDK copied or connected |
| [langchain-ai/langgraphjs](https://github.com/langchain-ai/langgraphjs) | `8169e17b2b598ff0de7820fefc0ff379c067e49e` | [MIT](https://github.com/langchain-ai/langgraphjs/blob/main/LICENSE) | Stateful graph orchestration, nodes/edges, interrupts and checkpointing (README/docs) | Used as orchestration design reference only; local bounded runner is original and does not import LangGraph |
| [docling-project/docling](https://github.com/docling-project/docling) | `dd1a6ec60074bfedc70b6abf484896bcfc1ae85d` | [MIT](https://github.com/docling-project/docling/blob/main/LICENSE) | Document conversion and structured extraction for PDF and office files (README/docs) | Reviewed as a future document parsing option; this MVP uses the Docling Serve REST API as an optional configured PDF conversion integration; no upstream code is copied |
| [assistant-ui/assistant-ui](https://github.com/assistant-ui/assistant-ui) | `d74241ac6a5d2aa628864353f42e04803993c808` | [MIT](https://github.com/assistant-ui/assistant-ui/blob/main/LICENSE) | React assistant runtime, thread and tool-call rendering (README/docs) | Used as trace-visibility reference only; this MVP is vanilla HTML/CSS/JS and imports no assistant-ui package |

Full upstream source is available at the links above; no upstream files or licensed code snippets are included in this deliverable. Attribution links are provided for the reviewed projects.
