---
description: Re-read all manual test cases (Excel, Google Sheets, Jira) and the automation repo; show counts, new cases since last run, duplicates and quality issues.
---

Run the **qa-test-discovery** agent (Agent tool, subagent_type `qa-test-discovery`) with the prompt: "Refresh the full test inventory and report." $ARGUMENTS

Then present to the user:
- total manual cases, by source file/sheet and by lifecycle status (Active / Modified / Draft - AI Generated / Pending Review / Deprecated / Superseded)
- **new since last run**, changed, and no-longer-in-source (still kept in the registry)
- automated tests by framework and status, tests without assertions
- detected column mapping per sheet and any skipped sheets (offer to add a column override if something is mapped wrong)
- duplicates and unavailable connectors
