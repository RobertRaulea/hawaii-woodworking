# Decisions Memory

Settled project decisions. Agents read this before planning and do not re-ask or contradict an entry. To add or change an entry, propose it to Robert with the ask tool and write it only after he agrees. Newest entries go at the bottom. Never record secrets here.

Entry format: `YYYY-MM-DD — Decision. Why. (Status: confirmed | to confirm | deferred)`

## Confirmed by Robert (2026-11-04)

- 2026-11-04 — Sell in Romania only, prices in RON. Why: shipping and fiscal setup exist only for RO. (Status: confirmed)
- 2026-11-04 — The company is a non-VAT payer; no VAT line on prices. Why: stated in the Terms and Conditions. Oblio and fiscal treatment still need an accountant check before launch. (Status: confirmed)
- 2026-11-04 — TEST and production are separate environments on purpose. TEST exists so testers can try the whole shop with prod-like (cloned) data before any real sale. The store must be thoroughly tested on TEST before production goes live. No remote action (deploy, publish, seed, activation) without explicit approval. (Status: confirmed)
- 2026-11-04 — Do not invent business values (shipping tariff, fiscal treatment, company data, payment methods). Ask, or list as a blocker. (Status: confirmed)
- 2026-11-04 — Agent skills (`.agents/skills/`, `.devin/skills/`, `.claude/skills/`, `skills-lock.json`) are committed so a colleague gets the same setup. The personal `.devin/config.local.json` is never committed. Supersedes the earlier "skills stay uncommitted" decision. (Status: confirmed)
- 2026-11-04 — Git hygiene: `main` is the only long-lived branch. Use short-lived branches and pull requests, delete them after merge, and keep no stale local branches or extra worktrees. (Status: confirmed)
- 2026-11-04 — A push to `main` auto-deploys to Vercel production (`magazin_online_hawaii_products`). Vercel preview builds fail by design because previews have no `VITE_APP_ENV`; this is not a bug. Never merge to `main` without Robert's approval. (Status: confirmed)
- 2026-11-04 — Launch blockers are handled in a separate conversation. See `docs/agent-instructions/ecommerce-mvp.md`. (Status: confirmed)
- 2026-11-04 — shadcn is not a dependency in `package.json`. Components are copied code in `src/components/ui/`; use the CLI via `npx shadcn@latest` only when needed. Do not overwrite existing components without approval (they carry POS, dark-mode, and Romanian-label customizations). (Status: confirmed)
- 2026-11-04 — Dependencies were updated to latest within current majors, plus vite 8. Stay on React 18, Tailwind 3, ESLint 9, TypeScript 5, and lucide-react 0.x until after launch; majors are a post-launch audit item. Never bypass `.npmrc` `min-release-age=7`. (Status: confirmed)
- 2026-11-04 — The shadcn refactor is done now, before launch, as an explicit exception to the "MVP only" rule. Why: Robert wants a cleaner base to keep building on. Scope approved: add variants to `ui/button.tsx` and `ui/badge.tsx` (existing variants stay untouched), add `NativeSelect`, `Field`, `Empty`, `Spinner`, `Tabs` and `Carousel` to `src/components/ui/`, and keep `@radix-ui/react-tabs` and `embla-carousel-react` as dependencies (pinned exact). Semantic colour tokens in `src/index.css` equal the exact Tailwind stone values used by the app. Supersedes the earlier "do not overwrite existing components without approval" only for these additions. (Status: confirmed)

## Confirmed by Robert (2026-11-05)

- 2026-11-05 — Shipping is a flat RON tariff (25.00 RON initially), editable in admin `/admin/shipping` (`shippingSettings` table, `shipping.manage` permission). Optional free-shipping threshold, COD toggle/fee/max also live there. Courier choice (Sameday/Cargus/FAN) is pending and can extend the settings shape later. (Status: confirmed)
- 2026-11-05 — Cash on delivery (ramburs): stock is allocated at order placement (insufficient stock rejects the order, never `needs_review`); no Oblio auto-invoice (manual until accountant confirms); revenue counts when the admin marks the order delivered; cancel before shipment restocks once and never sets `refundStatus`. (Status: confirmed)
- 2026-11-05 — The production payment gate stays on for both card and COD. Lifting it is a separate launch step with Robert's approval, not part of any feature work. (Status: confirmed)
- 2026-11-05 — Newsletter consent is timestamped (`newsletterConsentAt`: stamped on grant, kept while granted, cleared on withdrawal) as GDPR proof for future ad campaigns. Admin Customers shows phone, address and subscription status. (Status: confirmed)
- 2026-11-05 — On TEST, post-payment emails are really sent (customer and admin) and the Oblio invoice is simulated (number `TEST-XXXXXXXX`, no Oblio call). In production a real Oblio invoice is issued with `idempotencyKey` set to the order id, and the customer email carries the download link. If invoice creation fails, the customer still gets the email without the button and the admin verifies manually in Oblio (never auto-retry). COD invoices stay manual. Why: testers see the full flow without any fiscal side effect. (Status: confirmed)

- 2026-11-06 — At ship time, AWB and carrier (FAN Courier / Sameday / Cargus / Altul) are required. The customer automatically gets an email with the AWB and tracking link; COD orders also show the amount to pay the courier. The email is informational only: if it fails, the shipment stays valid and is not resent automatically. (Status: confirmed)
- 2026-11-05 — Order cancellation and return: a signed-in customer cancels their own order until it is `packed` (restock once; card orders get `refundStatus: "manual_required"`). A return after delivery is requested by the customer with a "Cere retur" button within 14 days of delivery; only an admin registers it (status `returned`, restock chosen by the admin after the physical check, same `refundStatus: "manual_required"`, refund is the full amount paid and is done manually). A refused parcel is registered by an admin from `shipped`. Emails go to the admin and to the customer. Not now: automatic Stripe refunds, Oblio storno, courier API, returns for guest orders. (Status: confirmed)

## Deferred until launch (do not work on now)

- Analytics: PostHog EU opt-in reporting lives in the external PostHog dashboard, not in admin. The consent gate in code stays mandatory. Revisit only right before or during the production launch.
- SEO: existing SEO work stands; any further SEO or ad decisions wait until launch time.

## Confirmed by Robert (2026-12-04)

- 2026-12-04 — Product sizes (variants) are built now, before launch, as an explicit exception to the "MVP only" rule. Each size is a separate product with its own price, stock, SKU and optional own images, linked to its siblings by a variant group. The storefront shows the group as one product with a size selector and a slot-machine price animation. The price per size is edited from admin. Stock, POS, transfers and orders stay per product and are unchanged. The model accepts more option types later (for example wood type). (Status: confirmed)

## Confirmed by Robert (2026-12-07)

- 2026-12-07 — Cart stock sync: the cart reads live available stock from Convex. When stock drops below the cart quantity, the quantity is reduced automatically and the customer sees a toast plus a persistent notice. A product with zero available stock (or no longer sellable) stays in the cart marked "Stoc epuizat" and blocks checkout until the customer removes it. The Stripe Checkout session expires after 31 minutes instead of 24 hours to shrink the window in which two customers pay for the same stock. Not now: reserving stock during payment. Why: customers must not discover missing stock only at payment, and a paid order without stock needs a manual refund. (Status: confirmed)
