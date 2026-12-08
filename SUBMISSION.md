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
npm test
node --check src/*.js public/app.js test/*.js
```

The test suite covers authentication and role boundaries, approval gates, SQLite migrations/reopen/rollback, real local persistence tools, AI provider configuration and bounds, source-text non-retention, and escalation idempotency. Final result: **14 tests passed, 0 failed**; syntax checks and `git diff --check` passed. The submitted browser recording was generated in an isolated Playwright context against a fresh SQLite file with `MEDBRIDGE_AI_PROVIDER=ollama` and `MEDBRIDGE_OLLAMA_MODEL=qwen3.5:9b`; the capture script asserts the live-Ollama and unverified labels and checks that extraction rows were returned. The local inference was verified with the built-in synthetic summary. This is not a hosted inference or public deployment claim.

## Hosting assessment

No hosted app has been deployed. Cloudflare could provide a no-cost prototype path with Workers, D1, and a Workers AI model that fits the included quota, but the present Node app is not compatible as-is. Cloudflare lists `node:sqlite` as a nonfunctional stub in Workers. Medbridge currently uses file-backed Node SQLite, a Node HTTP server entry point, in-memory sessions, and loopback Ollama. A complete port must replace persistence with D1, adapt the handler and session design to Workers, replace local Ollama with Workers AI, and re-run the security and end-to-end checks there.

As checked on 8 December 2026, the documented Free quotas are: Workers 100,000 requests/day and 10 ms CPU/invocation; D1 5 million rows read/day, 100,000 rows written/day, and 5 GB aggregate storage; Workers AI 10,000 Neurons/day. These quotas can reject further work when exceeded. The port, model choice, account configuration, public health path, and complete workflow have not been verified, so this submission does not claim the hosted app works or that its operation will remain within the free quotas.

References: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/).

## Upstream research and publication

The four assigned repositories were inspected; their commit heads, default branches, license evidence, relevant API patterns, and reuse decisions are recorded in [README.md](README.md). No upstream source code or other NIAT team's implementation was copied. This project is published at [github.com/deepak-c04/niat-team5-medbridge](https://github.com/deepak-c04/niat-team5-medbridge).
