# Medbridge — Team 5 submission

**Theme:** 12 — Agents for Social Good

**Problem:** After discharge, patients and care teams must coordinate medicines, appointments, diagnostic tests, recovery steps, and caregiver support across paperwork and calls. Missed logistical follow-ups can be hard to see.

**Solution:** Medbridge turns a synthetic discharge summary into a reviewable checklist. A patient uploads and corrects the unverified extraction, a doctor verifies it, then the patient separately approves coordination. Specialist agents create only approved local coordination tasks. The patient can consent to caregiver visibility; overdue work is surfaced to authorized users and included in a recovery coordination report.

## Demo

Watch the [3 minute 22 second walkthrough](demo-walkthrough.mp4) (H.264, 1440×960, 25 fps, 6,328,886 bytes). The capture uses the real server-side local Ollama provider against the synthetic `.txt` discharge summary and shows **LOCAL OLLAMA · LIVE AI** and **UNVERIFIED** in the UI before review. It continues through patient correction, doctor verification, patient approval, agent tool calls, consent-limited caregiver view, and the report. The clip contains synthetic records only. `ffmpeg -v error -i demo-walkthrough.mp4 -f null -` completed successfully; opening, 45-second extraction review, middle trace, and closing caregiver/report frames were visually checked. The capture script fails unless both status labels and at least two extracted rows are visible.

## Agent and safety design

The workflow includes a Discharge Document Analyzer, Recovery Plan Coordinator, Medication Reminder Agent, Appointment Coordinator, Diagnostic Test Coordinator, and Safety and Escalation Agent. The orchestrator is bounded, records its plan and actual tool inputs/outputs/observations, and persists coordination tasks and audit events. The local runner uses SQLite; the separate Cloudflare adapter uses D1. See [the agent architecture](docs/architecture.md).

The prototype does not diagnose, prescribe, change treatment, issue clinical instructions, contact pharmacies/labs/clinics, or replace a clinician. It only organizes instructions that appear in the document and marks extraction unverified until review. Medication reminders follow the clinician-verified extraction. Synthetic demo accounts and records only; never upload real patient information.

The local runner verifies scrypt password hashes and uses opaque server sessions. The Worker adapter verifies separate role passwords from Cloudflare secrets and stores only hashed, random session tokens in D1. Both enforce server-defined roles; caregiver access requires patient consent. Upload content is processed transiently and not retained; audit records omit source text. These are synthetic demo accounts, not production identity management or a healthcare compliance claim.

## Validation

Run from this directory:

```sh
npm test
node --check src/*.js public/app.js test/*.js
npm run cf:build
```

The tests cover both local and Worker API contracts: auth and role boundaries, approval gates, SQLite migrations/reopen/rollback, D1-backed Worker flow, Workers AI schema/label handling with a deterministic test stub, source-text non-retention, and escalation idempotency. Latest suite result: **16 tests passed, 0 failed**. The Cloudflare Vite/Worker build passed. A local `cf dev` + local D1 HTTP workflow passed health/static checks, patient upload, labeled demo extraction, correction, doctor verification, patient-approved coordination, missed follow-up escalation, caregiver view, and report. The submitted 3:22 browser recording was generated separately with real local Ollama (`qwen3.5:9b`), as described above. No real Workers AI inference was made.

Exact Cloudflare local validation commands:

```sh
npm ci
cp cloudflare/.dev.vars.example .dev.vars
# Replace each role password with a distinct random value of at least 16 characters.
npm run cf:migrate:local
npm run cf:dev -- --port 8799 --host 127.0.0.1
```

The `cf dev` smoke returned health/static 200; upload 201; labeled simulation extraction; doctor verification; four coordinated tasks; one missed-task escalation; two real tool-call trace entries; consented caregiver view; report 200. `cf dev` intentionally disables Workers AI in development.

## Cloudflare port and deployment status

No hosted app has been deployed. The Cloudflare Worker/D1/Workers AI adapter is implemented in this branch and passed local checks, but no account resources were created. The connected Cloudflare account was checked read-only; its Workers `standard` usage model indicates a paid plan. Per instruction, deployment is blocked unless a separate no-cost account is independently confirmed. Existing Workers and D1 databases were not reused.

The Worker request path and D1 migration were verified using local simulations. The `cf build` includes the Worker, assets, D1 binding, and Workers AI binding; Workers AI is disabled in development. Its binding adapter is tested with a deterministic mock, not a live hosted inference. Before a future deployment, a dedicated D1 must be created only after a no-cost account is confirmed, its ID substituted for the local placeholder, the migration applied remotely, role passwords added as Cloudflare secrets, Workers AI explicitly enabled, and the complete public path retested. The documented free quotas are Workers 100,000 requests/day and 10 ms CPU/invocation; D1 5 million rows read/day, 100,000 rows written/day, and 5 GB aggregate storage; Workers AI 10,000 Neurons/day. These quotas can reject work when exceeded. This submission makes no public hosting or hosted inference claim.

References: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/).

## Upstream research and publication

The four assigned repositories were inspected; their commit heads, default branches, license evidence, relevant API patterns, and reuse decisions are recorded in [README.md](README.md). No upstream source code or other NIAT team's implementation was copied. This project is published at [github.com/deepak-c04/niat-team5-medbridge](https://github.com/deepak-c04/niat-team5-medbridge).
