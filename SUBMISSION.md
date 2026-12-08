# Medbridge — Team 5 submission

**Theme:** 12 — Agents for Social Good

**Problem:** After discharge, patients and care teams must coordinate medicines, appointments, diagnostic tests, recovery steps, and caregiver support across paperwork and calls. Missed logistical follow-ups can be hard to see.

**Solution:** Medbridge turns a synthetic discharge summary into a reviewable checklist. A patient uploads and corrects the unverified extraction, a doctor verifies it, then the patient separately approves coordination. Specialist agents create only approved local coordination tasks. The patient can consent to caregiver visibility; overdue work is surfaced to authorized users and included in a recovery coordination report.

## Demo

Watch the [3 minute 29 second React + FastAPI walkthrough](demo-walkthrough-fastapi-react.mp4) (H.264, 1440×900, 25 fps, 2,411,308 bytes). It demonstrates the current React UI through the same-origin FastAPI gateway and local Node workflow API: patient consent and the bundled fictional summary, clearly labeled deterministic extraction marked **UNVERIFIED**, patient correction, doctor review and verification, separate patient approval, local tasks/tools/trace/report, then consent-limited caregiver access. Captions explicitly state that no booking, external traffic, hosted inference, or deployment is shown. The clip contains synthetic records only; credentials and other projects are not visible. Full decode and start/middle/end frames were checked.

The [4 minute 6 second local Ollama walkthrough](demo-walkthrough.mp4) is retained as the AI alternate. It shows **LOCAL OLLAMA · LIVE AI**, **UNVERIFIED**, field provenance, and the same approval gates using only the bundled synthetic note. This new primary React clip uses deterministic simulation; it does not claim live AI.

## Agent and safety design

The workflow includes a Discharge Document Analyzer, Recovery Plan Coordinator, Medication Reminder Agent, Appointment Coordinator, Diagnostic Test Coordinator, and Safety and Escalation Agent. The orchestrator is bounded, records its plan and actual tool inputs/outputs/observations, and persists coordination tasks and audit events in SQLite. See [the agent architecture](docs/architecture.md).

The prototype does not diagnose, prescribe, change treatment, issue clinical instructions, contact pharmacies/labs/clinics, or replace a clinician. It only organizes instructions that appear in the document and marks extraction unverified until review. Medication reminders follow the clinician-verified extraction. Synthetic demo accounts and records only; never upload real patient information.

Authentication verifies server-side password hashes and uses opaque server sessions and role-based access. Caregiver access requires patient consent. Upload content is processed transiently and not retained; audit records omit source text. The local demo is not production identity management or a healthcare compliance claim.

## Validation

Run from this directory:

```sh
npm ci
npm test
npm run build
node --check src/*.js public/app.js test/*.js scripts/*.js api/*.js
npm exec --yes --package=esbuild -- esbuild 'api/coordinate.js' --bundle --platform=node --format=esm '--external:node:*' --outfile=/tmp/medbridge-hosted-bundle.mjs
```

**Local AI evidence (8 Dec 2026):** Ollama `0.40.16`, model `qwen3.5:9b` (`d63f830f28d5`, 7.6 GB). A read-only inspection of the temporary capture database after the browser run showed `live-ai-ollama`, `unverified`, 4 extracted instructions, provenance v1, one patient-edit review issue, doctor approval, one actual orchestration run, 4 tasks, and one open escalation. The stored record did not contain the uploaded source text.

The prior pre-adapter source revision `fdd2957e876a778331365cae720ac0452e7823ca` passed **32/32** tests and its build, syntax, bundle, and diff checks. The current adapter revision passed **34/34** tests, `npm run build`, JavaScript syntax checks across `src/*.js`, `public/app.js`, `test/*.js`, `scripts/*.js`, and `api/*.js`, all eleven Vercel route bundles plus bundle syntax checks, and `git diff --check`. The repository build script validates the deployment manifest; it is not a hosted Vercel build. The refreshed video was captured earlier at `9298f942c664284b4c90c3967ec5ea21bd897fa7` and exercises local Ollama with an uploaded synthetic `.txt` file. No hosted inference has been made.

## Hosting and live inference status

This branch adds an isolated Vercel Functions + Neon Postgres adapter, but it has **not** been deployed and no live hosted inference or database request has been made. The connected Vercel account is Hobby; its visible project is unrelated and must remain untouched. An import attempt for the target GitHub branch returned a repository-access error, so the owner must authorize this repository for Vercel Git integration (or authorize Vercel CLI). The connected Neon console is signed out; deployment requires signing into an existing Neon account, selecting or creating a Neon Free project, and configuring its server-only `DATABASE_URL`. No Neon project or database URL is configured.

Setup manifest: Vercel project root `/`, Framework preset `Other`, output directory `public`, eleven explicit Node.js route functions in `api/`, each 45 seconds maximum, and a Neon Free `DATABASE_URL`. Hosted role passwords use backend-only `MEDBRIDGE_DEMO_PASSWORD_HASHES`, containing scrypt hashes; `scripts/hash-demo-password.js` generates one hidden-input password hash at a time. Idempotent Neon schema initialization runs transactionally on first API use. No Vercel project, Neon account/project/database, credential, payment, or deployment was created. Use only Vercel Hobby and Neon Free; do not upgrade or enable paid usage.

The hosted AI adapter is wired but has not been run against a live provider. `/api/extract` requires patient authentication and consent on a hosted-sample record; it rejects any non-fixture text or extra request fields before provider invocation. It enforces the Neon-backed cap of 3 requests per role per hour and 30 per day, calls only `nvidia/nemotron-3.5-lightning-free` with NVIDIA-only routing through Vercel OIDC, validates output schema and exact instruction/date grounding, and attaches field provenance. It fails closed without fallback. The UI discloses that NVIDIA logs prompts and outputs and accepts only the built-in fictional fixture; never submit real patient data. Hosted deterministic parsing remains separately labeled `DEMO SIMULATION`. All inference route tests use an injected model mock; no live hosted inference, database connection, or public deployment has been tested. The local synthetic flow remains the separately evidenced AI path through loopback-only Ollama and stays `UNVERIFIED` until review.

## FastAPI + React verification

The local alternative under `fastapi-react/` is a React/Vite UI served by a FastAPI gateway, which proxies to the existing Node workflow API on loopback. FastAPI waits for the Node API readiness probe before startup completes, reports dependency failure through `/api/health`, and streams request bodies with a 7 MB cap before forwarding. The gateway boundary suite passes **5/5**; the existing Node suite passes **34/34**; the React production build (`vite build`), FastAPI import/compile, root manifest build, and `git diff --check` pass. `npm run qa:roles` builds the UI and runs a loopback-only browser test against a fresh temporary database.

A same-origin FastAPI-to-Node smoke was run against a fresh temporary SQLite database using deterministic simulation and synthetic fixture data only. It verified the React page response, unauthenticated 401, authenticated cookie login, consented upload, unverified extraction, patient review, doctor resolution and verification, doctor-role rejection for patient coordination, patient approval, four created tasks, actual tool trace, recovery report, consent-filtered caregiver state, and absence of the source summary from persisted records. The local Ollama and hosted NVIDIA providers were not called during this smoke. It does not constitute a hosted deployment or live AI verification.

## Judge QA matrix

Checks below were run locally against synthetic-only records. PASS means an automated regression or browser/API walkthrough exercised the behavior; it does not mean a production integration exists.

| Severity | Area | Result | Evidence / boundary |
|---|---|---|---|
| Critical | Six role dashboards, authentication, and data isolation | PASS | Playwright opened the same `/` route as patient, doctor, hospital admin, caregiver, pharmacy, and diagnostic lab; role headings and filtered state were checked. Refresh preserved each session; logout returned state API 401. Cross-role writes and completion by pharmacy/lab are rejected. Admin sees redacted metadata. |
| Critical | Patient correction → doctor verification → patient approval | PASS | Patient edits create clinician review; unresolved flags block verification/coordination; doctor cannot coordinate; patient must separately approve. After resolution, the warning clears while historical flags remain in audit; edits invalidate stale approval. |
| High | Consent and caregiver access | PASS | Patient document consent precedes upload; caregiver consent is separate and remains revocable after doctor approval/coordination. Browser QA confirmed revocation removes caregiver-visible record and tasks after refresh. Caregiver is read-only and has no recovery report endpoint. |
| High | Persistence and source privacy | PASS | SQLite migration/transaction/reopen checks pass; source text is transient, absent from stored state and audit. FastAPI smoke used a fresh temporary database. |
| High | Coordination and failure recovery | PASS | Bounded local tools create tasks and flag overdue work. Pharmacy and lab dashboards expose a task-scoped logistics issue action; both create human escalations. The patient report counts those issues under “Needs attention.” Partner completion actions are denied. |
| Medium | Sessions and logout | PASS | HttpOnly/SameSite session cookie, server-side role, expiry, logout, and unauthenticated 401 paths are covered. Local credentials are ephemeral per run. |
| Medium | React/FastAPI runtime | PASS | FastAPI readiness waits for the Node child; health is 503 when it is unavailable; gateway rejects oversized streamed requests. Same-origin login/cookie proxy, refresh, logout/401 and six-role browser checks passed. The interface is a single page at `/`; no multi-page navigation is implemented. |
| Medium | AI and provenance | PASS / LIMITED | Local Ollama synthetic extraction was independently evidenced in the alternate clip. Current primary React clip uses labeled deterministic simulation. Provenance/contradiction gates have synthetic adversarial tests. Hosted inference is not live-tested. |
| Not implemented | External booking, alerts, or live provider actions | NOT AVAILABLE | No pharmacy, diagnostic lab, clinic, traffic/notification, calendar, or messaging integration is connected. Tool effects stay in local SQLite. Hospital admin API report is available, but the React view does not render a report panel for that role; caregiver/partner roles have no report panel. |
| Not implemented | Arbitrary PDF upload in React mode | NOT AVAILABLE | React accepts only its bundled synthetic text fixture. The Node API has an optional Docling PDF path, but Docling is unconfigured and is not in the React walkthrough. |
| Not implemented | Production healthcare deployment | NOT DEPLOYED | Vercel/Neon adapter is unprovisioned; no hosted database, public app, hosted inference request, production identity, or healthcare compliance validation. |

Commands and current results: `npm test` **34/34**, FastAPI gateway tests **5/5**, `npm run qa:roles` PASS for all six roles plus revocation and partner escalation, root `npm run build` PASS, React/Vite build PASS, JavaScript syntax checks PASS, Python compile PASS, `git diff --check` PASS. The role QA uses one route, persists login across refresh, confirms logout/401, verifies patient→doctor→patient gates, caregiver revoke filtering, pharmacy/lab issue reporting and denied completion. Credentials are read in memory only; calls stay on loopback with deterministic simulation and temporary SQLite.

## Judge pack

**30-second pitch:** Medbridge closes the handoff gap after discharge. Local AI turns a synthetic discharge document into candidate medication, appointment, test, and recovery tasks. Patients can correct it, doctors verify it, and patients separately approve coordination. Each extracted field carries source-line evidence when grounded; unsupported or conflicting items block coordination until a doctor resolves or excludes them. The demo coordinates locally and never diagnoses, changes treatment, or contacts a real provider.

**Reliable three-minute demo path:**

1. Sign in as synthetic patient `meera`; upload the included synthetic summary and confirm patient consent (caregiver sharing is a separate checkbox).
2. With local Ollama running, select **Analyze with AI**. Point out `LOCAL OLLAMA · LIVE AI` and `UNVERIFIED`; show the field provenance panel with label, line number, column span, and line hash.
3. Save patient corrections. If an item changes, show the clinician review flag and explain that the old doctor approval is invalidated.
4. Switch to doctor `dr-lee`; compare each flagged field with the original local document, record a resolution, and verify. Unresolved issues block coordination; ambiguous or conflicting tasks must be excluded.
5. Switch back to patient; separately approve coordination. Show the actual agent tool trace, created checklist, missed follow-up escalation, consented caregiver view, and recovery report.

**Three evidence-backed differentiators:**

- Field-level traceability: local extraction stores label, line/column spans, and SHA-256 digests without source excerpts; synthetic tests cover unsupported fields and dates plus conflicting dates and medication amounts.
- Independent human gates: tests show that patient correction cannot resolve clinician issues, doctor approval cannot substitute for patient coordination consent, and any changed field invalidates prior doctor approval.
- Two explicitly separated AI paths: local Ollama produced the synthetic walkthrough extraction; the hosted adapter is restricted to the fixed synthetic fixture and has a tested hard NVIDIA-only route, but has not received a live hosted request. The deterministic hosted parser is labeled simulation.

**Likely judge questions:**

- *Is this a clinical decision or medication app?* No. It does not diagnose, prescribe, alter instructions, or send clinical messages. It organizes tasks from a clinician-approved source and requires separate doctor verification and patient consent.
- *Is a hosted model doing extraction in the public demo?* There is no public deployment and no live hosted request yet. The implemented hosted AI path can send only the built-in synthetic fixture to NVIDIA's free-trial route after patient consent; it has not been verified live. The recorded AI path is local Ollama, and hosted deterministic parsing remains an explicitly labeled simulation.

**Limitations:** synthetic records only; local Ollama required for live AI; bounded text checks can miss contradictions and are not clinical validation; clinician must compare with the original source; PDF parsing needs an unconfigured Docling service; no clinic/pharmacy/lab communication, notifications, production identity controls, healthcare compliance certification, hosted database, or public deployment. The previous desktop recording is retained as `demo-walkthrough-historical.mp4` and is not the submission clip.


## Upstream research and publication

The four assigned repositories were inspected; their commit heads, default branches, license evidence, relevant API patterns, and reuse decisions are recorded in [README.md](README.md). No upstream source code or other NIAT team's implementation was copied. This project is published at [github.com/deepak-c04/niat-team5-medbridge](https://github.com/deepak-c04/niat-team5-medbridge).
