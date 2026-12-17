# Go/No-Go Checklist: R1.1.0

| Field | Value |
|---|---|
| Meeting | 27 Jan 2027 |
| Chair (role) | Release Manager |
| Decision makers (role) | Product Owner, Tech Lead, QA Lead |
| Jira | MJ-79 |

A single **No** on a mandatory item (M) means **No-Go**, unless the Product Owner records a written waiver.

| # | Area | Check | M/O | Evidence | Result |
|---|---|---|---|---|---|
| 1 | Scope | All stories MJ-64 to MJ-69 and MJ-72 to MJ-74 are "In Review" or later, with acceptance criteria met | M | Jira filter `labels = R1.1.0` | ☐ Yes ☐ No |
| 2 | Code | Both branches merged; `main` CI green; one Alembic head | M | GitHub Actions run, `alembic heads` | ☐ Yes ☐ No |
| 3 | Testing | Test Plan §10 exit criteria met (≥ 95% pass; 0 Highest/High open) | M | 10-Test-Summary-Report | ☐ Yes ☐ No |
| 4 | Traceability | Every FR in 05-RTM has at least one passed test | M | RTM "Test Status" column | ☐ Yes ☐ No |
| 5 | Regression | The 173 existing manual cases re-run on BASE with no new failures | M | Manual test sheets 01–14 | ☐ Yes ☐ No |
| 6 | Money | Stacking examples E1–E5 verified on BASE | M | TS-L-06 result | ☐ Yes ☐ No |
| 7 | Security | RBAC tests for the new permissions pass; promotion tables read-only for SQL Practice | M | TS-C-04, TS-X-03 | ☐ Yes ☐ No |
| 8 | Data | `make backup` taken; downgrade/upgrade rehearsed | M | Backup file name; TS-X-02 | ☐ Yes ☐ No |
| 9 | Flags | All three flags verified on and off | M | TS-X-01 | ☐ Yes ☐ No |
| 10 | UAT | Product Owner sign-off on UAT scenarios 1–3 | M | Signed Test Plan §7 | ☐ Yes ☐ No |
| 11 | Docs | Release notes final; API docs (Swagger) and DATABASE_SCHEMA.md updated | O | PR links | ☐ Yes ☐ No |
| 12 | Training | Manual cases 15–17 in the repo and in Drive; training defects documented | O | Drive folder | ☐ Yes ☐ No |
| 13 | Support | Support briefed on points adjustment and coupon troubleshooting | O | — | ☐ Yes ☐ No |

## Decision

☐ **GO**  ☐ **GO with conditions**: ____________  ☐ **NO-GO**: re-assess on ________

| Role | Name | Signature | Date |
|---|---|---|---|
| Product Owner | | | |
| Tech Lead | | | |
| QA Lead | | | |
| Release Manager | | | |
