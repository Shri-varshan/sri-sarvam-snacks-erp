# FactoryIQ — System Design Note

## 1. Architecture & Data Model

FactoryIQ links two operational loops (**Sales** and **Production**) at a single source of truth: an **append-only stock ledger** (`stock_movements`). Every business rule (stock checks, GST split, weighted-average costing, BOM variance, and invoice numbering) runs inside `SECURITY DEFINER` PostgreSQL RPCs (mirrored in `src/lib/localBackend.ts` for offline/local evaluation).

```mermaid
erDiagram
  app_users ||--o{ orders : submits
  customers ||--o{ orders : places
  customers ||--o{ invoices : billed
  orders ||--|{ order_lines : contains
  orders ||--o| invoices : generates
  invoices ||--|{ invoice_lines : contains
  invoices ||--o{ dispatches : ships
  invoices ||--o{ payments : collects
  invoices ||--o{ credit_notes : cancels
  products ||--o{ order_lines : ordered
  products ||--o| recipes : uses_BOM
  recipes ||--|{ recipe_lines : requires
  items ||--o{ products : finished_item
  items ||--o{ recipe_lines : ingredient
  items ||--o{ purchase_lines : bought
  suppliers ||--o{ purchases : supplies
  purchases ||--|{ purchase_lines : contains
  production_runs }o--|| products : produces
  production_runs ||--|{ production_run_lines : consumes
  items ||--o{ stock_movements : ledger_entries
```

## 2. Stock & BOM Consumption Model

- **Ledger-derived balances**: Stock is never stored as an editable number. Any item's balance is always:
  $$\text{Balance}(item) = \sum \text{stock\_movements.qty}$$
  Receipts (`opening`, `purchase`, `production_receipt`, `credit_note_return`) post positive quantities; issues (`production_issue`, `sale_dispatch`) post negative quantities. Every movement records `source_type` and `source_id` for full document traceability.
- **Concurrency safety**: `fn_approve_order` acquires a row lock (`SELECT ... FOR UPDATE`) on the order and checks finished-goods `fn_stock_balance` before moving to `approved`, preventing overselling under concurrent approvals.
- **BOM scaling & unit conversion**: Each product links to a `recipes` header (`batch_output_qty`) and `recipe_lines` (`qty_per_batch`). When logging a run with multiplier $b$ (`p_batch_count`), planned consumption is $\text{qty\_per\_batch} \times b$ and expected output is $\text{batch\_output\_qty} \times b$. Floor entries in `g`/`ml` convert deterministically to base units (`kg`/`l`) via `convertUnit` (`src/lib/units.ts`).
- **Variance flagging**: For each ingredient and yield:
  $$\text{Variance \%} = \frac{\text{Actual} - \text{Planned}}{\text{Planned}} \times 100$$
  Any deviation strictly exceeding `settings.variance_tolerance_pct` (default `3.00%`) is flagged (`abs(variance_pct) > 3`).
- **Adding a second pack size (e.g., 500 g)**: Create a `500g` finished `items` row, a `products` row pointing to it, and a `recipes` row referencing the same raw `items` scaled by `2.5x` (or share a base batch recipe), with zero schema changes.

## 3. Costing, Valuation & GST Rules

- **Inventory valuation — Running Weighted Average**: On every positive receipt (`fn_add_stock`), `items.avg_cost` updates using `NUMERIC(14,4)` arithmetic:
  $$\text{New Avg Cost} = \frac{(\text{Qty On Hand} \times \text{Old Avg Cost}) + (\text{Receipt Qty} \times \text{Receipt Rate})}{\text{Qty On Hand} + \text{Receipt Qty}}$$
  Chosen over FIFO because small snack factories mix raw flour/oil lots in common bins and need immediate per-run costing without lot-tracking overhead.
- **Production cost per packet**:
  $$\text{Material Cost} = \sum \text{round}(\text{Actual Qty}_i \times \text{Avg Cost}_i, 2)$$
  $$\text{Cost per Packet} = \text{round}\left(\frac{\text{Material Cost} + \text{Labour} + \text{Power/Gas} + \text{Other Overheads}}{\text{Actual Good Packets}}, 2\right)$$
  Overheads are allocated per run equally across good output packets (damaged packets consume material cost and reduce good yield, automatically raising unit cost).
- **GST & Credit Notes**: `fn_create_invoice` allocates financial-year sequential numbers (`YYYY-YY/0001`) via row-locked `counters`. Intra-state customers (`customer.state_code = settings.state_code = '33'`) split 5% GST equally into CGST (`2.5%`) + SGST (`2.5%`); inter-state customers receive IGST (`5%`). Posted invoices are never deleted; `fn_cancel_invoice` issues a sequential Credit Note (`CN-YYYY-YY/xxxx`), returns dispatched stock to the ledger, and logs to `audit_log`.
