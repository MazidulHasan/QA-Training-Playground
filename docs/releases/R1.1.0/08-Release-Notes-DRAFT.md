# QA Playground Shop: v1.1.0 "Shopper Engagement" (DRAFT)

> **Draft.** This text is published as the GitHub release on 29 Jan 2027 after Go/No-Go. Items are confirmed against the test summary report before publishing.

## What's new

### Coupon codes
- Enter a promo code in your cart or at checkout. Percent-off and fixed-amount codes are supported.
- Codes can have start and end dates, a minimum spend and usage limits.
- **Admins:** a new **Admin → Coupons** page to create, edit and deactivate codes.

### Loyalty rewards
- Earn **1 point per $1** spent on goods, credited when your order is delivered.
- Spend points at checkout: **100 points = $1**, from 500 points, covering up to 50% of the order after any coupon.
- **Account → Rewards** shows your balance and full points history.
- **Support and admins** can adjust a customer's points with a reason. Every adjustment is audited.

### Wishlist
- Tap the ♥ on any product to save it. Your wishlist lives at **Account → Wishlist**.
- See at a glance when a saved item's price has dropped or it is out of stock. Move it to your cart in one click.
- Get a notification when a saved item gets cheaper or is back in stock. You can turn alerts off per item.

## For QA trainees
- **47 new manual test cases** in modules 15–17 (coupons, loyalty, wishlist).
- **New training defects** to find, enabled with `make broken-on` or the Behaviour Controller:
  - `coupon_case_sensitive`
  - `loyalty_cap_off_by_one`
  - `wishlist_badge_stale`
- **New `problem_user` behaviour:** inverted wishlist hearts.
- New Playwright specs and Postman folders for every new endpoint.

## Changes for operators
- **New feature flags:** `features.coupons_enabled`, `features.loyalty_enabled`, `features.wishlist_enabled`.
- **Migrations:** `0003_wishlist` and `0004_promotions` run automatically on start.
- **Docker image tags** now include `COMPOSE_PROJECT_NAME`, so several checkouts can run side by side.

## Upgrade notes
- No action is required for existing data. Existing orders get `coupon_discount = 0` and `points_discount = 0`.
- Rollback: switch the flags off, or `alembic downgrade 0002`.

## Known issues
- _To be filled from the Test Summary Report._

Jira: MJ-61 (release), MJ-62 (promotions), MJ-63 (wishlist)
