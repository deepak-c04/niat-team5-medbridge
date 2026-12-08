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

Requires Node.js 22.13+ with `node:sqlite` (tested on Node 24.22.0). The hosted deployment adapter uses the dependencies listed in `package.json`; the local demo continues to use SQLite and local provider configuration.

```sh
cd outputs/medbridge-mvp
npm ci
npm test
npm start
```

Open <http://127.0.0.1:4173>. Use the role-specific one-time password printed in the server terminal. Usernames are `meera`, `dr-lee`, `admin`, `caregiver`, `pharmacy`, and `lab` (with a distinct password for each). The local database is created at `data/medbridge.sqlite`; set `MEDBRIDGE_DATA_FILE` to change it.

To use real local AI, start Ollama on this machine and select the installed model. The default endpoint is loopback-only (`127.0.0.1:11434`); the server rejects non-loopback Ollama URLs. This local provider does not need an API key:

```sh
MEDBRIDGE_AI_PROVIDER=ollama MEDBRIDGE_OLLAMA_MODEL=qwen3.5:9b npm start
```

The server talks to Ollama using a bounded `/api/chat` request. Uploaded text is sent only to the local loopback service and is never persisted by Medbridge. The UI identifies local inference as **LOCAL OLLAMA · LIVE AI**; every result remains **UNVERIFIED** until review. For a hosted OpenAI-compatible provider, use `OPENAI_API_KEY` on the server (optional `OPENAI_BASE_URL` and `OPENAI_MODEL`); the key is never returned to the browser. This checkout verified a real local inference using only the built-in synthetic summary. No hosted OpenAI credential is configured, Gemini support is not implemented, and Docling PDF conversion remains unconfigured without `DOCLING_URL`.

No hosted deployment is configured or claimed. A Cloudflare Workers + D1 + Workers AI path is technically plausible on free quotas, but this checkout is not deployable there as-is: Workers documents `node:sqlite` as a nonfunctional stub, while this app currently uses Node's file-backed SQLite and `node:http` server entry point. A real port must replace that persistence layer with D1, adapt request handling to the Worker runtime, move sessions away from isolate memory, and replace loopback-only Ollama with Workers AI. It must then pass the same auth, consent, source-retention, approval-gate, and end-to-end workflow checks in that runtime. We did not perform that port or deploy. Current documented free quotas include 100,000 Worker requests/day and 10 ms CPU per request, D1 5 million rows read/day, 100,000 rows written/day and 5 GB aggregate storage, and Workers AI 10,000 Neurons/day; limits are enforced and service can fail at quota. See [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), and [Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/).

The Cloudflare Workers/D1 assessment remains separate from this branch; this implementation did not re-enable Cloudflare or modify its deployment state.

## Vercel + Neon deployment adapter (not yet deployed)

This branch adds a separate Vercel Functions adapter and Neon Postgres persistence. It does not replace the local Node/SQLite/Ollama demo. The adapter implements the existing patient → patient correction → doctor verification → patient approval → local coordination task workflow, including persistent hashed-password sessions, consent-filtered caregiver state, role-scoped partner tasks, audit metadata, report, actual orchestration trace, and persistent tool outputs. The database is initialized from the idempotent `db/migrations/001_initial.sql` schema on the first API request using a Neon transaction; the request adapter also uses a revision check so concurrent full-state writes fail with HTTP 409 instead of silently overwriting newer data.

### Deployment manifest

- Vercel project root: repository root (`/`).
- Framework preset: **Other**; output directory: `public` (declared in `vercel.json`).
- Runtime: Eleven explicit Vercel Node.js Functions under `api/`—one per API route—sharing `src/vercel-entry.js`, each with a 45-second maximum. This remains within the documented [12-function Hobby cap](https://vercel.com/docs/functions/runtimes); do not add a twelfth endpoint without rechecking the account limit.
- Required server-only variables: `DATABASE_URL` from a Neon Free project and `MEDBRIDGE_DEMO_PASSWORD_HASHES` (JSON object of demo usernames to `scrypt$<base64url salt>$<128-char hex hash>` values). Never set these as client-exposed `NEXT_PUBLIC_*` variables.
- To create each password hash, run `node scripts/hash-demo-password.js meera` (or one of `dr-lee`, `admin`, `caregiver`, `pharmacy`, `lab`) in an interactive terminal; enter a unique synthetic-demo password at the hidden prompt. Combine the printed one-property JSON objects into the secret variable. Raw passwords are not included in Git.
- No AI key is needed. A Vercel deployment receives its OIDC token in the function request and uses it server-side with AI Gateway. Local calls intentionally have no Vercel token path; tests inject stubs and never call the network.
- No database project, Vercel project, hosted environment variables, or deployment was created by this branch. A Vercel Hobby account and a Neon Free project must be selected/configured by the project owner before deployment. Do not connect the unrelated existing Vercel project.

### Hosted AI and privacy boundary

The hosted adapter accepts only an exact match for the included `fixtures/synthetic-discharge-summary.txt`; all other uploaded text is rejected before persistence or provider transmission. Hosted AI stores summary/restriction text from the fixture and accepts only instruction phrases and due dates found in that fixture. Free-form logistics notes are replaced with a fixed demo message, and changes after doctor verification are rejected. Hosted PDF parsing is disabled until a free Docling service is verified. The UI shows a disclosure before upload and again before analysis. The only configured hosted model is `nvidia/nemotron-3.5-lightning-free`, restricted to provider `nvidia` using AI Gateway's hard provider allowlist. No model/provider fallback is configured. The model is currently listed as Free, but its provider states that all prompts and outputs are logged and that this route is trial-only, not for production or business-critical use. Therefore this adapter is for a synthetic demo only: never send real patient, personal, confidential, or sensitive data. See the [model listing](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free), [AI Gateway OIDC docs](https://vercel.com/docs/ai-gateway/authentication-and-byok), and [provider allowlist behavior](https://vercel.com/docs/ai-gateway/models-and-providers/provider-options).

Database-backed quota guards cap the demo at 30 hosted AI attempts per UTC day globally and 3 per role per hour; request bodies are capped at 48 KB, the AI prompt at 20 KB, output at 32 KB/1,200 tokens, and provider time at 30 seconds. No paid fallback or credit activation is used. These are application guards, not a guarantee that provider pricing or availability will remain unchanged; review the model listing before any later deployment. Results stay `unverified` until patient review and doctor verification, and tasks still require a separate patient approval. The application does not make clinical decisions or send real appointments, pharmacy requests, or lab orders.

Vercel OIDC authentication is documented for deployed functions; the current local environment has no Vercel project token, Neon URL, or demo password hashes. No live hosted inference, database connection, or hosted end-to-end flow has been tested. The adapter's tests use injected database/provider doubles and assert that local paths do not make network calls. Neon Free currently lists $0 pricing and enforced compute/storage/transfer limits; Vercel Hobby pauses at included limits. Check current [Neon pricing](https://neon.com/pricing), [Vercel Hobby limits](https://vercel.com/docs/limits/overview), and Vercel's [function runtime behavior](https://vercel.com/docs/functions/runtimes) before enabling a project.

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

Run `npm ci`, `npm test`, and `npm run build` from this directory. Tests cover local auth/approval gates and hosted adapter no-secret/no-network paths, model/provider pinning, output bounds, role/consent workflow, quota/error behavior, Neon migration initialization and rollback, revision conflicts, source non-retention, and escalation idempotency. The manifest check does not claim a hosted deployment. A separate local Ollama inference smoke with synthetic data is documented above.

## Assigned repository research and reuse record

The following repositories were inspected on **8 December 2026**. The listed commit is the observed head of the default `main` branch. License evidence comes from GitHub repository metadata and the repository license file. Docling Serve request and response fields were checked against the [official Docling REST API guide](https://github.com/docling-project/docling/blob/main/docs/usage/api_server/rest_api.md): multipart `files`, `/v1/convert/file`, and the `document.md_content` response. Their APIs and implementation patterns informed the design; **no source code was copied** and no other NIAT team's implementation was imported.

| Repository | Default branch head | License evidence | Relevant API / pattern reviewed | Use in this MVP |
|---|---|---|---|---|
| [medplum/medplum](https://github.com/medplum/medplum) | `c703b3d21dcca6e5fb1f9446a0a57fce8f1239fb` | [Apache-2.0](https://github.com/medplum/medplum/blob/main/LICENSE.txt) | FHIR API/SDK, SMART-on-FHIR / OAuth permissions, server-side Bots, healthcare React components (README) | Used as standards/security reference only; no FHIR server or SDK copied or connected |
| [langchain-ai/langgraphjs](https://github.com/langchain-ai/langgraphjs) | `8169e17b2b598ff0de7820fefc0ff379c067e49e` | [MIT](https://github.com/langchain-ai/langgraphjs/blob/main/LICENSE) | Stateful graph orchestration, nodes/edges, interrupts and checkpointing (README/docs) | Used as orchestration design reference only; local bounded runner is original and does not import LangGraph |
| [docling-project/docling](https://github.com/docling-project/docling) | `dd1a6ec60074bfedc70b6abf484896bcfc1ae85d` | [MIT](https://github.com/docling-project/docling/blob/main/LICENSE) | Document conversion and structured extraction for PDF and office files (README/docs) | Reviewed as a future document parsing option; this MVP uses the Docling Serve REST API as an optional configured PDF conversion integration; no upstream code is copied |
| [assistant-ui/assistant-ui](https://github.com/assistant-ui/assistant-ui) | `d74241ac6a5d2aa628864353f42e04803993c808` | [MIT](https://github.com/assistant-ui/assistant-ui/blob/main/LICENSE) | React assistant runtime, thread and tool-call rendering (README/docs) | Used as trace-visibility reference only; this MVP is vanilla HTML/CSS/JS and imports no assistant-ui package |

Full upstream source is available at the links above; no upstream files or licensed code snippets are included in this deliverable. Attribution links are provided for the reviewed projects.
