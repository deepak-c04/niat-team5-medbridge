# Medbridge — Team 5 submission

**Theme:** 12 — Agents for Social Good

**Problem:** After discharge, patients and care teams must coordinate medicines, appointments, diagnostic tests, recovery steps, and caregiver support across paperwork and calls. Missed logistical follow-ups can be hard to see.

**Solution:** Medbridge turns a synthetic discharge summary into a reviewable checklist. A patient uploads and corrects the unverified extraction, a doctor verifies it, then the patient separately approves coordination. Specialist agents create only approved local coordination tasks. The patient can consent to caregiver visibility; overdue work is surfaced to authorized users and included in a recovery coordination report.

## Demo

Watch the [4 minute 6 second walkthrough](demo-walkthrough.mp4) (H.264, 1440×900, 25 fps, 2,870,151 bytes). A browser-page recording shows an actual synthetic `.txt` upload, real local Ollama extraction, **LOCAL OLLAMA · LIVE AI**, **UNVERIFIED**, source-line/hash provenance, a patient-edited review gate, the doctor's recorded resolution, separate patient approval, the real tool trace, one missed-follow-up escalation, the report, and consent-limited caregiver view. The clip contains only synthetic records; credentials and other projects are not visible. Both the source recording and MP4 fully decode with FFmpeg, and start, extraction/review, trace, report, and ending caregiver frames were visually checked.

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

The current source revision `fdd2957e876a778331365cae720ac0452e7823ca` passes **32/32** tests, `npm run build`, JavaScript syntax checks across `src/*.js`, `public/app.js`, `test/*.js`, `scripts/*.js`, and `api/*.js`, all eleven Vercel route bundles plus bundle syntax checks, and `git diff --check`. The repository build script validates the deployment manifest; it is not a hosted Vercel build. The refreshed video was captured earlier at `9298f942c664284b4c90c3967ec5ea21bd897fa7` and exercises local Ollama with an uploaded synthetic `.txt` file. No hosted inference has been made.

## Hosting and live inference status

This branch adds an isolated Vercel Functions + Neon Postgres adapter, but it has **not** been deployed and no live hosted inference or database request has been made. The connected Vercel account is Hobby; its visible project is unrelated and must remain untouched. An import attempt for the target GitHub branch returned a repository-access error, so the owner must authorize this repository for Vercel Git integration (or authorize Vercel CLI). The connected Neon console is signed out; deployment requires signing into an existing Neon account, selecting or creating a Neon Free project, and configuring its server-only `DATABASE_URL`. No Neon project or database URL is configured.

Setup manifest: Vercel project root `/`, Framework preset `Other`, output directory `public`, eleven explicit Node.js route functions in `api/`, each 45 seconds maximum, and a Neon Free `DATABASE_URL`. Hosted role passwords use backend-only `MEDBRIDGE_DEMO_PASSWORD_HASHES`, containing scrypt hashes; `scripts/hash-demo-password.js` generates one hidden-input password hash at a time. Idempotent Neon schema initialization runs transactionally on first API use. No Vercel project, Neon account/project/database, credential, payment, or deployment was created. Use only Vercel Hobby and Neon Free; do not upgrade or enable paid usage.

Hosted live inference is explicitly disabled: `/api/extract` returns 503 before request-body parsing and cannot call the dormant provider client or quota counter. The hosted demo path accepts only the built-in synthetic summary and uses a deterministic parser labeled `DEMO SIMULATION`; it is not AI. This avoids sending discharge content to the trial provider, which logs inputs and outputs. The UI warns that hosted mode accepts only the synthetic fixture. The local synthetic flow remains the AI-powered evaluation path through loopback-only Ollama; it is independently labeled `LOCAL OLLAMA · LIVE AI` and remains `UNVERIFIED` until review. No hosted inference, database connection, or public deployment has been tested.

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
- Real but bounded AI with safe fallback semantics: local Ollama produced the synthetic demo extraction; separate hosted live inference is disabled, while deterministic hosted parsing is explicitly labeled simulation. No provider is claimed live in hosted mode.

**Likely judge questions:**

- *Is this a clinical decision or medication app?* No. It does not diagnose, prescribe, alter instructions, or send clinical messages. It organizes tasks from a clinician-approved source and requires separate doctor verification and patient consent.
- *Is the deployed/hosted model doing the extraction?* No. There is no public deployment and no hosted AI request. The real AI path demonstrated is local Ollama on the synthetic fixture; hosted mode is a deterministic sample-only simulation because the trial provider logs prompts and outputs.

**Limitations:** synthetic records only; local Ollama required for live AI; bounded text checks can miss contradictions and are not clinical validation; clinician must compare with the original source; PDF parsing needs an unconfigured Docling service; no clinic/pharmacy/lab communication, notifications, production identity controls, healthcare compliance certification, hosted database, or public deployment. The previous desktop recording is retained as `demo-walkthrough-historical.mp4` and is not the submission clip.


## Upstream research and publication

The four assigned repositories were inspected; their commit heads, default branches, license evidence, relevant API patterns, and reuse decisions are recorded in [README.md](README.md). No upstream source code or other NIAT team's implementation was copied. This project is published at [github.com/deepak-c04/niat-team5-medbridge](https://github.com/deepak-c04/niat-team5-medbridge).
