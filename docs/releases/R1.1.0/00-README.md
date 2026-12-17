# Release R1.1.0 "Shopper Engagement": document pack

Status: **Draft for review** (17 Dec 2026). Target release: **29 Jan 2027**, tag `v1.1.0`.

| Feature | Branch | Local environment | Jira epic |
|---|---|---|---|
| F1 Coupon Codes + F2 Loyalty Rewards | `feature/R1.1-promotions` | http://localhost:8081 | MJ-62 |
| F3 Wishlist with Price-Drop & Back-in-Stock Alerts | `feature/R1.1-wishlist` | http://localhost:8082 | MJ-63 |
| Baseline / integration | `main` | http://localhost:8080 | MJ-61 |

## Documents

| # | Document | Purpose | Owner (role) | Status |
|---|---|---|---|---|
| 01 | [Business Requirements (BRD)](01-BRD-Business-Requirements.md) | Why we build it: objectives, scope, business requirements BR-01 to BR-20 | Business Analyst | Draft 0.9 |
| 02 | [Functional Requirements (FRS)](02-FRS-Functional-Requirements.md) | What exactly it does: FR-C, FR-L, FR-W, stacking rules, NFRs | Business Analyst | Draft 0.9 |
| 03 | [Technical Design (TDD)](03-TDD-Technical-Design.md) | How it is built: schema, APIs, file-by-file changes per branch | Tech Lead | Draft 0.9 |
| 04 | [Test Strategy & Plan](04-Test-Strategy-and-Plan.md) | How it is verified: levels, techniques, 33 scenarios, exit criteria | QA Lead | Draft 0.9 |
| 05 | [Traceability Matrix (RTM)](05-RTM-Traceability-Matrix.csv) | BR → FR → Jira → design → tests | QA Lead | Draft |
| 06 | [Release, Branching & Environment Plan](06-Release-Branching-Environment-Plan.md) | Branches, merge order, three localhost environments, timeline, rollback | Release Manager | Draft 0.9 |
| 07 | [RAID Log](07-RAID-Log.md) | Risks, assumptions, issues, dependencies | Release Manager | Live |
| 08 | [Release Notes (draft)](08-Release-Notes-DRAFT.md) | What users will read on release day | Product Owner | Draft |
| 09 | [Go/No-Go Checklist](09-Go-No-Go-Checklist.md) | Release decision gate | Release Manager | Template |
| 10 | Test Summary Report | Results at the end of the test cycle | QA Lead | _Created during MJ-79_ |

## Jira map (project MJ, label `R1.1.0`)

| Epic | Children |
|---|---|
| MJ-61 Release Management | MJ-77 document pack · MJ-78 parallel environments · MJ-79 regression, UAT & Go/No-Go · MJ-80 merge, tag & flags |
| MJ-62 Promotions | MJ-64 coupon admin · MJ-65 apply coupon · MJ-66 redemption & limits · MJ-67 earn points · MJ-68 redeem & stacking · MJ-69 rewards page & adjustment · MJ-70 migration 0004 · MJ-71 QA assets |
| MJ-63 Wishlist | MJ-72 save/remove · MJ-73 wishlist page · MJ-74 alerts · MJ-75 migration 0003 · MJ-76 QA assets |

## Document control

- **Review:** the documents are edited by pull request and reviewed by the approver named in each header.
- **Baselining:** after sign-off the version becomes **1.0**. Later changes go through a change request (a Jira Task under MJ-61) and bump the minor version.
- **IDs are stable:** requirement IDs are never re-used or renumbered. Removed requirements are struck through.
