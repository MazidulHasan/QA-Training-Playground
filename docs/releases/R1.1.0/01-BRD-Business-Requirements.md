# Business Requirements Document (BRD)

**Release R1.1.0 "Shopper Engagement"**

| Field | Value |
|---|---|
| Document ID | QAP-R1.1-BRD |
| Version | 0.9 (Draft for review) |
| Status | Draft: awaiting Product Owner sign-off |
| Author (role) | Business Analyst |
| Approver (role) | Product Owner |
| Jira | Epics MJ-61 (Release), MJ-62 (Promotions), MJ-63 (Wishlist) |
| Related | 02-FRS, 03-Technical-Design, 04-Test-Plan |

## Revision history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | Business Analyst | Initial outline from discovery workshop |
| 0.9 | 2026-12-17 | Business Analyst | Full draft for review |
| 1.0 | _pending_ | — | Baselined after sign-off |

---

## 1. Executive summary

QA Playground Shop (the training storefront) works end to end today: catalogue, cart, checkout, orders, returns, reviews and the admin back office. It has no way to **reward** a customer or to **bring a customer back**. Every visit that does not end in a purchase is lost, and nothing in the product encourages a second order.

Release R1.1 adds three capabilities:

| # | Feature | What it does for the business |
|---|---|---|
| F1 | **Coupon Codes** | Lets marketing run discount campaigns (welcome offers, seasonal sales) without a code change. |
| F2 | **Loyalty Rewards** | Rewards repeat purchases with points that are spent as a discount on later orders. |
| F3 | **Wishlist with Price-Drop and Back-in-Stock Alerts** | Captures "not today" purchase intent and brings the shopper back at the right moment. |

The playground is a QA training product, so each feature also adds new, realistic **test surface** for trainees: money calculations, concurrency, state machines, notifications and feature flags.

## 2. Business objectives

| ID | Objective | Measure of success (90 days after go-live) |
|---|---|---|
| BO-1 | Increase first-order conversion | ≥ 20% of new customers' first orders use a coupon |
| BO-2 | Increase repeat purchase | Repeat-order rate up by 10 percentage points; ≥ 30% of eligible customers redeem points |
| BO-3 | Recover abandoned intent | ≥ 15% of wishlist items are moved to the cart; ≥ 10% of price-drop alerts lead to an order within 7 days |
| BO-4 | Expand the QA training catalogue | ≥ 45 new manual test cases, an automated suite for every new endpoint, and ≥ 3 new Behaviour Controller defects |

## 3. Scope

### 3.1 In scope

- **F1 Coupon Codes:**
  - Admin coupon management.
  - Applying one coupon per order at the cart or checkout.
  - Percent and fixed-amount coupons.
  - Validity dates, a minimum spend, and total and per-customer usage limits.
- **F2 Loyalty Rewards:**
  - Points earned on delivered orders and redeemed at checkout.
  - Stacking with coupons under fixed rules.
  - Points history.
  - Admin adjustments with a reason.
- **F3 Wishlist:**
  - Saving and removing products.
  - A wishlist page with move-to-cart.
  - In-app notifications for price drops and back-in-stock.
- One **feature flag** per feature, so each can be switched off without a deploy.
- Seed data, Behaviour Controller training defects, automation, and manual test cases for all three features.

### 3.2 Out of scope (candidates for R1.2 or later)

- Email, SMS and push delivery. Alerts are in-app only.
- Points expiry, tiers (silver or gold) and referral rewards.
- Coupons limited to specific products or categories, BOGO deals and automatic cart-level promotions.
- Shared or public wishlists, and multiple named wishlists.
- Currencies other than USD.

## 4. Stakeholders

| Role | Interest | RACI for R1.1 |
|---|---|---|
| Product Owner | Business value, scope, priorities | **A**ccountable |
| Business Analyst | Requirements, acceptance criteria | **R**esponsible (BRD, FRS) |
| Tech Lead | Design, branch strategy, code quality | **R**esponsible (TDD, build) |
| QA Lead | Test strategy, sign-off on quality | **R**esponsible (Test Plan, RTM) |
| Release Manager | Plan, environments, go/no-go | **R**esponsible (Release Plan, RAID) |
| Marketing (business user) | Runs coupon campaigns | **C**onsulted |
| Customer Support | Adjusts points, answers complaints | **C**onsulted |
| QA trainees | Use the new features as training material | **I**nformed |

## 5. Business requirements

Priority uses **MoSCoW**: Must, Should, Could, Won't.

### 5.1 F1 Coupon Codes (Jira epic MJ-62)

| ID | Requirement | Priority | Jira |
|---|---|---|---|
| BR-01 | Marketing must be able to create, edit and deactivate coupon codes from the back office, without a developer. | Must | MJ-64 |
| BR-02 | A coupon gives either a percentage off or a fixed amount off the merchandise subtotal. | Must | MJ-64, MJ-65 |
| BR-03 | A coupon may have a start date, an end date and a minimum spend. | Must | MJ-64, MJ-65 |
| BR-04 | A coupon may be limited to N uses in total and M uses per customer. The limit must hold even when many customers check out at once. | Must | MJ-66 |
| BR-05 | A customer can apply **one** coupon per order. A wrong or expired code must say why it failed. | Must | MJ-65 |
| BR-06 | Cancelling an order gives the coupon use back. | Should | MJ-66 |

### 5.2 F2 Loyalty Rewards (Jira epic MJ-62)

| ID | Requirement | Priority | Jira |
|---|---|---|---|
| BR-07 | Customers earn points on what they actually paid for goods, once the goods have been delivered. | Must | MJ-67 |
| BR-08 | Points can be spent as a discount on a later order, in fixed steps, up to a limit per order. | Must | MJ-68 |
| BR-09 | Points and a coupon can be used on the same order. The combined discount follows one published rule and can never exceed the goods value. | Must | MJ-68 |
| BR-10 | Customers can see their balance and every movement of points. | Should | MJ-69 |
| BR-11 | Support can add or remove points with a written reason. Every change is audited. | Should | MJ-69 |
| BR-12 | Points earned on goods that are later refunded are taken back. | Should | MJ-67 |

### 5.3 F3 Wishlist with alerts (Jira epic MJ-63)

| ID | Requirement | Priority | Jira |
|---|---|---|---|
| BR-13 | A signed-in customer can save a product to a wishlist from the product list or the product page, and remove it again. | Must | MJ-72 |
| BR-14 | The wishlist page shows the current price and stock of each saved item, and moves an item to the cart in one action. | Must | MJ-73 |
| BR-15 | The customer is notified when a saved item gets cheaper. | Should | MJ-74 |
| BR-16 | The customer is notified when an out-of-stock saved item is back in stock. | Should | MJ-74 |
| BR-17 | The customer can turn alerts off for an individual item. | Could | MJ-74 |

### 5.4 Cross-cutting

| ID | Requirement | Priority | Jira |
|---|---|---|---|
| BR-18 | Each feature can be switched on or off at runtime by an admin (feature flag). | Must | MJ-70, MJ-75 |
| BR-19 | Every feature has seed data, manual test cases, automated tests and at least one intentional training defect. | Must | MJ-71, MJ-76 |
| BR-20 | The current and future builds can run side by side on one machine for comparison testing. | Must | MJ-78 |

## 6. Business rules (summary)

The binding detail is in the FRS (02). The rules below are the ones the Product Owner agreed in the discovery workshop.

1. **Coupon first, points second.** Points can cover at most **50%** of the amount left after the coupon.
2. **Points value:** 100 points = $1.00. Points are redeemed in multiples of 100, with a minimum of 500.
3. **Earning:** 1 point per whole dollar of goods value after discounts. Shipping and tax do not earn points. Points are credited at **delivery**.
4. **Shipping and tax follow the existing rules**, applied to the discounted amount:
   - Free shipping from $50.
   - Tax at 8%.
5. **Wishlist** holds at most **50** items per customer, each product once.

## 7. Assumptions and constraints

- **A-1:** The existing pricing function already accepts a discount, so no change is needed to the shipping or tax rules.
- **A-2:** In-app notifications (the existing Notifications page) are enough for R1.1.
- **C-1:** The release must not change the behaviour of any existing endpoint for a customer who does not use the new features. The existing suite of 173 regression cases must still pass.
- **C-2:** Everything ships behind feature flags that are **off by default**.
- **C-3:** Development happens on **two feature branches**. Promotions (F1 + F2) and Wishlist (F3) can each be tested on their own local environment before integration.

## 8. Dependencies

- Existing notification service (F3), pricing function and order service (F1, F2), admin settings and feature flags, and the Behaviour Controller.
- The parallel environments task MJ-78 must be done before feature QA starts.

## 9. Risks (top 3; full list in 07-RAID-Log)

| ID | Risk | Mitigation |
|---|---|---|
| R-01 | Discount rounding errors lead to wrong totals | Backend-only calculation, decision-table tests and a DB CHECK constraint |
| R-02 | Coupon over-redemption under load | Row lock on the coupon, plus a concurrency test |
| R-03 | Both branches change shared files, causing merge conflicts | Fixed merge order (wishlist first) and a planned rebase |

## 10. Approval

| Role | Decision | Date | Signature |
|---|---|---|---|
| Product Owner | ☐ Approved ☐ Approved with changes ☐ Rejected | | |
| Tech Lead | ☐ Reviewed | | |
| QA Lead | ☐ Reviewed | | |
