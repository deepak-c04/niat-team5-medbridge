# Medbridge — Team 5 submission

**Theme:** 12 — Agents for Social Good

**Problem:** After discharge, patients and care teams must coordinate medicines, appointments, diagnostic tests, recovery steps, and caregiver support across paperwork and calls. Missed logistical follow-ups can be hard to see.

**Solution:** Medbridge turns a synthetic discharge summary into a reviewable checklist. A patient uploads and corrects the unverified extraction, a doctor verifies it, then the patient separately approves coordination. Specialist agents create only approved local coordination tasks. The patient can consent to caregiver visibility; overdue work is surfaced to authorized users and included in a recovery coordination report.

## Demo

Watch the [3 minute 22 second walkthrough](demo-walkthrough.mp4) (H.264, 1440×960, 25 fps, 6,328,886 bytes). The capture uses the real server-side local Ollama provider against the synthetic `.txt` discharge summary and shows **LOCAL OLLAMA · LIVE AI** and **UNVERIFIED** in the UI before review. It continues through patient correction, doctor verification, patient approval, agent tool calls, consent-limited caregiver view, and the report. The clip contains synthetic records only. `ffmpeg -v error -i demo-walkthrough.mp4 -f null -` completed successfully; opening, 45-second extraction review, middle trace, and closing caregiver/report frames were visually checked. The capture script fails unless both status labels and at least two extracted rows are visible.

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

The test suite covers authentication and role boundaries, approval gates, SQLite migrations/reopen/rollback, real local persistence tools, AI provider configuration and bounds, source-text non-retention, and escalation idempotency. Final result on the implementation branch: **25 tests passed, 0 failed**. `npm run build`, `node --check src/*.js public/app.js test/*.js scripts/*.js api/*.js`, `git diff --check`, and an esbuild bundle of the Vercel endpoint passed. The bundle was 1.3 MB. The repository build script validates the local deployment manifest; it is not a hosted Vercel build. The submitted browser recording was generated in an isolated Playwright context against a fresh SQLite file with `MEDBRIDGE_AI_PROVIDER=ollama` and `MEDBRIDGE_OLLAMA_MODEL=qwen3.5:9b`; the capture script asserts the live-Ollama and unverified labels and checks that extraction rows were returned. The local inference was verified with the built-in synthetic summary. This is not a hosted inference or public deployment claim.

## Hosting and live inference status

This branch adds an isolated Vercel Functions + Neon Postgres adapter, but it has **not** been deployed and no live hosted inference or database request has been made. The verified account access is Vercel Hobby; the only visible existing Vercel project is unrelated and must remain untouched. No Neon project or database URL is configured.

Setup manifest: Vercel project root `/`, Framework preset `Other`, output directory `public`, eleven explicit Node.js route functions in `api/`, each 45 seconds maximum, and a Neon Free `DATABASE_URL`. Hosted role passwords use backend-only `MEDBRIDGE_DEMO_PASSWORD_HASHES`, containing scrypt hashes; `scripts/hash-demo-password.js` generates one hidden-input password hash at a time. Idempotent Neon schema initialization runs transactionally on first API use. No account, project, database, credential, payment, or deployment was created.

The hosted adapter only accepts the included synthetic discharge summary. It rejects arbitrary text and PDF before AI transmission, limits saved corrections to source phrases and dates, replaces free-form logistics notes, and blocks edits after doctor verification. The UI discloses before input that NVIDIA may log prompts and outputs. The fixed model is `nvidia/nemotron-3.5-lightning-free`, restricted to NVIDIA with the AI Gateway hard provider allowlist and no model/provider fallback. The model listing currently marks it Free, but NVIDIA states that all prompts and outputs are logged and that the model is trial-only, not production/business-critical. This is synthetic-demo-only; never use real patient, personal, confidential, or sensitive data. See [model details](https://vercel.com/ai-gateway/models/nvidia/nemotron-3.5-lightning-free), [Vercel OIDC](https://vercel.com/docs/ai-gateway/authentication-and-byok), and [provider allowlist semantics](https://vercel.com/docs/ai-gateway/models-and-providers/provider-options).

The adapter applies a 30-attempt global daily AI cap, 3 attempts per role per hour, 48 KB request limit, 20 KB prompt cap, and bounded output/time. It preserves the patient correction → doctor verification → separate patient approval gates. All hosted inference and persistence tests use injected test doubles; no live request has been verified. The original local SQLite/Ollama flow and recording remain unchanged.


## Upstream research and publication

The four assigned repositories were inspected; their commit heads, default branches, license evidence, relevant API patterns, and reuse decisions are recorded in [README.md](README.md). No upstream source code or other NIAT team's implementation was copied. This project is published at [github.com/deepak-c04/niat-team5-medbridge](https://github.com/deepak-c04/niat-team5-medbridge).
