# Manual test cases

One CSV per module. The same files are kept as Google Sheets in the Drive folder
[QA Training Playground — Manual Test Cases](https://drive.google.com/drive/folders/1Hj7nPDFdz5BMBSuGaB357Q2SOS84RfQs) for execution tracking; this folder is the
source of truth. Work is tracked in Jira epic **MJ-46**.

Unless a case says otherwise, start from a reset database (`make reset-db`) and the
`normal` profile. Demo passwords: customers `Playground@123`, `admin_user` `Admin@123`
(from `.env.example`).

| Module | File | Cases | Jira task | Stories | Google Sheet |
|---|---|---|---|---|---|
| 01 Authentication & session | [01-authentication-session.csv](01-authentication-session.csv) | 15 | MJ-47 | MJ-7 | [open](https://docs.google.com/spreadsheets/d/1vTkLrQ528VdtLRAl-sNkx3GhQHnqq3KnQsoYoGehtJw/edit) |
| 02 Product catalogue | [02-product-catalogue.csv](02-product-catalogue.csv) | 14 | MJ-48 | MJ-11 | [open](https://docs.google.com/spreadsheets/d/1VZbL2NPuCu9Ik1za1WH1wK9HLWY-_bq8NQfhzSQkJ_8/edit) |
| 03 Shopping cart | [03-shopping-cart.csv](03-shopping-cart.csv) | 12 | MJ-49 | MJ-12 | [open](https://docs.google.com/spreadsheets/d/1evPlzKgt0mRqw7z9BiDex8aoyS89ovuIi1HlxeGQr0I/edit) |
| 04 Checkout & payments | [04-checkout-payments.csv](04-checkout-payments.csv) | 12 | MJ-50 | MJ-13 | [open](https://docs.google.com/spreadsheets/d/1v300cxbNx-EWrip-Qsinnl1Eroy9dTQzd6rumj4hJM0/edit) |
| 05 Orders | [05-orders.csv](05-orders.csv) | 9 | MJ-51 | MJ-14 | [open](https://docs.google.com/spreadsheets/d/17XOk9lphpIIxHcQX3DzNd-f1QB6SIG54U4P7jxTFe4I/edit) |
| 06 Returns & reviews | [06-returns-reviews.csv](06-returns-reviews.csv) | 12 | MJ-52 | MJ-15 | [open](https://docs.google.com/spreadsheets/d/1k-3ytIFY2enO58BjV5i7WLa67R7PPQkM4vjMJhqItsQ/edit) |
| 07 Customer account | [07-customer-account.csv](07-customer-account.csv) | 11 | MJ-53 | MJ-16 | [open](https://docs.google.com/spreadsheets/d/1NRJ0YhGpA8bMytr68V88GNt33GbWq35tpfP_cEduuGY/edit) |
| 08 Admin back office & RBAC | [08-admin-back-office-rbac.csv](08-admin-back-office-rbac.csv) | 14 | MJ-54 | MJ-17 | [open](https://docs.google.com/spreadsheets/d/1pp1zbj6eWz-pLDUUfCKcKtI54dgO11vxIDjbV8M7Pig/edit) |
| 09 API contract & Swagger | [09-api-contract-swagger.csv](09-api-contract-swagger.csv) | 11 | MJ-55 | MJ-19, MJ-20, MJ-9 | [open](https://docs.google.com/spreadsheets/d/1NQ16GVfiT6MPyHs4UFJtKz4u0eiBWMLGRgu5PKrl4Q0/edit) |
| 10 SQL Practice | [10-sql-practice.csv](10-sql-practice.csv) | 13 | MJ-56 | MJ-21, MJ-22 | [open](https://docs.google.com/spreadsheets/d/1eRlgw5uHI2Y8jqAKBWGCh-38CYAx55_lXM_WWh1yZq8/edit) |
| 11 User personas | [11-user-personas.csv](11-user-personas.csv) | 11 | MJ-57 | MJ-24 | [open](https://docs.google.com/spreadsheets/d/1QV8UsMK2JqR8hT7dgMJkJO4LYACapG2PZANP92-TIV0/edit) |
| 12 Test Lab | [12-test-lab.csv](12-test-lab.csv) | 9 | MJ-58 | MJ-25 | [open](https://docs.google.com/spreadsheets/d/1wtQxMHOAVbXW49R3YY7aznKiyFiSPDgDRd_ktZCE4fA/edit) |
| 13 Behaviour Controller | [13-behaviour-controller.csv](13-behaviour-controller.csv) | 17 | MJ-59 | MJ-26, MJ-27, MJ-28, MJ-29 | [open](https://docs.google.com/spreadsheets/d/1U6lWTu0qdGWczdM7QVPRONHqyh_2BkA-P78pAU9VTlU/edit) |
| 14 MCP server | [14-mcp-server.csv](14-mcp-server.csv) | 13 | MJ-60 | MJ-31, MJ-32, MJ-33, MJ-34 | [open](https://docs.google.com/spreadsheets/d/1w3BchGWgvng6NlAP4sbeCSPKnTeNH1Of5rE-7fmZeak/edit) |

**Total: 173 test cases.**

## Columns

`Test Case ID` · `Module` · `Title` · `Related Story` · `Priority` (High/Medium/Low) · `Type` · `Preconditions` · `Test Data` · `Steps` · `Expected Result` · `Status` (Not Run / Pass / Fail / Blocked) · `Actual Result` · `Executed By` · `Execution Date` · `Defect (Jira)`

When a case fails, raise a **Bug** in the MJ project, link it to the related story and put its key
in the `Defect (Jira)` column.
