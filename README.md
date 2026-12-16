# Working Capital Desk




Free working-capital and 13-week cash-forecast desk for Indian MSMEs — built for the
rank-1 deep problem: the working-capital trap (delayed customer payments, a long
collection cycle and a wide formal-credit gap).

**Free forever. Starts empty. No login, no bank connection, no paywall, no auto-send.**

## Screens

- **Dashboard** — cash today (user-entered), money stuck in receivables, payables due,
  inventory lock, GST ITC blocked, 30-day cash-gap alert, runway days, closing-cash chart.
- **13-Week Cash Forecast** — weekly cash in/out, opening/closing balances, chart,
  per-week extra in/out, and a what-if slider that delays every customer collection
  (0–60 days, counted from today for already-overdue invoices).
- **Receivables** — customer, invoice, amount, received, due/promise dates, days late,
  part-paid and promise-broken flags, copy-ready chase draft (sent by you, never auto-sent).
- **Payables** — supplier, bill, amount, paid, due date, priority, and a micro/small
  MSME 45-day check flag.
- **Inventory Lock** — item, quantity × unit cost, days in stock, slow/dead flags
  (thresholds editable in Settings).
- **GST ITC Tracker** — month/supplier, ITC claimed vs ITC in GSTR-2B, blocked credit,
  supplier follow-up status and copy-ready follow-up draft.
- **Actions** — today's queue ranked by cash impact, with severity pills.
- **Reports** — evidence report as PDF (jsPDF) or CSV, plus a full JSON backup.
- **Settings** — business name, cash today, weekly other in/out, stock thresholds,
  export/import backup, delete everything.

## Rules the product keeps

- Deterministic math only; every assumption is labelled in the UI
  (collections land on promise/due dates, overdue items sit in week 1).
- Planning math, not financial, tax or legal advice — the MSME 45-day and GST ITC
  flags say "check with your CA".
- Amounts are stored as integer paise; the UI works in INR (en-IN formatting).
- Nothing is pre-filled: the first screen is an empty desk with a 4-step start.

## Tech

React + TypeScript + Tailwind CSS, Lucide icons, Recharts, jsPDF.
Typed server actions with a per-artifact SQLite database (Drizzle schema in
`server/src/schema.ts`, migrations in `drizzle/`).

## Source layout

- `client/src/App.tsx` — all screens, forecast engine and report builders
- `client/src/theme.css` — ink-teal / emerald design tokens, light + dark
- `server/src/actions.ts` — typed actions (getState, CRUD, import, delete-all)
- `server/src/schema.ts` — settings, receivables, payables, inventory, GST ITC, forecast weeks
- `drizzle/` — SQL migrations

## Verified behaviour

- Empty start, then cash ₹1,00,000 + receivable ₹2,00,000 (30 days late) +
  payable ₹1,50,000 → lowest 13-week closing ₹1,50,000.
- What-if delay +30 days → lowest closing −₹50,000 with a negative-week alert.
- Dead stock (198 days) and blocked ITC (₹18,000) flagged; Actions ranked
  ₹2,00,000 > ₹1,50,000 > ₹50,000 > ₹18,000.
- PDF report downloads; delete-all returns the desk to a clean empty state.
- Mobile layout: no page-level horizontal overflow; floating pill navigation
  scrolls internally and keeps the active tab in view.

## How it works
1. Enter cash today.
2. Add receivables (customer, amount, due date) and payables (supplier/rent/salary, due date).
3. See a 13-week cash forecast: weekly cash in, cash out and closing balance.
4. Move the what-if delay slider to see danger weeks if customers pay late.
5. Follow the Action list ranked by cash impact: chase, delay, sell dead stock, unblock GST ITC.
6. Track inventory lock and blocked GST ITC. Download PDF/CSV report.
Example: cash Rs1,00,000 + receivable Rs2,00,000 - payable Rs1,50,000. If the customer delays 30 days, lowest closing can drop to -Rs50,000, highlighted before salary day.
Free, starts empty, private data, no bank login, no auto-send. Deterministic math, assumptions labelled, not financial advice.


## Features — working capital management India

Free working capital management for India: a cash flow forecast for MSME owners, a receivables tracker, payables tracker, inventory lock tracker and GST ITC tracker in one desk. No signup, starts empty, private data, no bank login and no auto-send.

- 13-week cash flow forecast MSME planning with weekly opening/closing balances and danger-week alerts
- Receivables tracker with due/promise dates, days late and copy-ready chase drafts
- Payables tracker with MSME 45-day check flags
- Inventory lock and slow/dead stock flags
- GST ITC tracker for blocked input tax credit and GSTR-2B follow-up
- What-if delay slider, action list ranked by cash impact, PDF/CSV reports

## FAQ

### What is working capital management for an MSME in India?
It is tracking cash today against money owed by customers (receivables), money owed to suppliers (payables), stock locked in inventory and GST ITC blocked, so short-term cash gaps are visible before they happen.

### How does the 13-week cash flow forecast work?
Enter cash today, add receivables and payables with due dates, and the desk builds weekly cash in, cash out and closing balance for 13 weeks. Example: cash Rs1,00,000 + receivable Rs2,00,000 - payable Rs1,50,000; if the customer delays 30 days, the lowest closing balance can fall to -Rs50,000.

### Is it free and private?
Yes. It is free, starts empty, needs no signup, has no bank login and never auto-sends messages. Your data stays private.

### Is this financial advice?
No. It is deterministic planning math with labelled assumptions, not financial, tax or legal advice. Check MSME 45-day and GST ITC flags with your CA.



