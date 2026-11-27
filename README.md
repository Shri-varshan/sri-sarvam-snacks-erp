# Sri Sarvam Snacks — Order-to-Audit ERP

An end-to-end shop, kitchen production, GST billing, and financial audit system built for **Sri Sarvam Snacks** (Tiruchirappalli, Tamil Nadu) using React, TypeScript, Tailwind CSS, and Supabase PostgreSQL.

## What it does

Two operational loops meet at finished-goods inventory and feed the tamper-evident stock ledger and auditor GST registers:

- **Sales & Dispatch loop:** Field salesman capture (mobile-first with Tamil/English UI, natural text/voice quick order parsing, offline queue & auto-sync) → Admin verification (qty/rate edits, per-SKU finished-goods stock cover check) → FY-numbered GST tax invoice (`CGST+SGST` intra-state or `IGST` inter-state, printable PDF + WhatsApp/email share) → Dispatch → Collections & credit-note cancellation.
- **Kitchen & Production loop:** Supplier raw/packaging purchases (weighted-average cost) → BOM-driven batch production (`Murukku 200g`, `Murukku 500g`, `Madras Mixture 200g`, `Nendran Banana Chips 200g`, `Ghee Mysore Pak 250g`) with `kg`/`g` & `l`/`ml` conversions → Planned-vs-actual variance (`±3%` configurable tolerance) & Mass-Balance Loss Forensics → Per-packet cost & margin.
- **Role-Gated Authentication & Staff Provisioning:** Department-verified login portals (`Field Sales`, `Billing & Dispatch`, `Kitchen & Production`, `Accounts & Audit`, `Owner Desk`) plus Owner/Admin **Staff & Access** provisioning with temporary credential slips, mandatory first-login password setup, self-service password change, and instant account deactivation.

## Live Demo & Evaluator Access (GitHub Pages)

The hosted demo at **https://shri-varshan.github.io/sri-sarvam-snacks-erp/** runs in **isolated browser sandbox mode** (`VITE_LOCAL_MODE=true`), preloaded with the complete Sri Sarvam Snacks raw-to-finished catalog and ledger so reviewers can test all 5 departments safely without affecting the live shop database:

- On the login page, use the **Recruiter & Evaluator Sandbox Mode** card to enter any department portal in 1 click.
- Once inside any portal, use the top **Evaluator Sandbox · Switch Department** bar to tour **Field Sales (TN / KA) → Kitchen & Production → Billing & Dispatch → Accounts & Audit → Owner Desk** seamlessly.
- In production (`VITE_LOCAL_MODE=false` with Supabase), sandbox controls are automatically hidden and strict department-verified authentication is enforced.

## Stack & Security Architecture

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS
- **Backend:** Supabase (PostgreSQL, GoTrue Auth, Row-Level Security, and `SECURITY DEFINER` RPCs)
- **Ledger & Precision:** `NUMERIC(14,3)` quantities, `NUMERIC(14,2)` currency, append-only SHA-256 hash-chained `stock_movements` ledger (`fn_ledger_integrity` + live chain verification in Audit portal).

## Running locally

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
npm install
npm test        # runs unit + end-to-end benchmark, RBAC, hash-chain & staff auth tests
npm run dev     # starts Vite dev server
```

### Connecting to Live Supabase PostgreSQL

1. Open your Supabase project's **SQL Editor** and run [`supabase/FULL_SETUP.sql`](./supabase/FULL_SETUP.sql) (or run the migrations in [`supabase/migrations/`](./supabase/migrations) in chronological order: schema → business logic → benchmark seed → enhancements → reliability/SHA-256 → Sri Sarvam Snacks catalog → real staff auth).
2. Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_LOCAL_MODE=false` in `.env`.

## Department Portals

| Portal | Role | Responsibilities |
| --- | --- | --- |
| **Field Sales** | `salesman` | Shop orders (EN/தமிழ்), quick order parser, offline sync, order tracking & customer sales |
| **Billing & Dispatch** | `admin` | Order approval & stock cover, GST invoices, dispatch, collections, shop settings & staff provisioning |
| **Kitchen & Production** | `production` | Stock gauges, raw purchases (`kg`/`g`, `l`/`ml`), multi-product BOM production runs & loss forensics |
| **Accounts & Audit** | `auditor` | Read-only sales register, GSTR-1 summary, customer ageing, SHA-256 ledger verification, CSV & PDF exports |
| **Owner Desk** | `owner` | Daily factory pulse, margin & wastage forensics, Staff & Access governance, Section 5 benchmark verifier |

See [DESIGN.md](./DESIGN.md) for the database design, stock/BOM math, and costing notes.
