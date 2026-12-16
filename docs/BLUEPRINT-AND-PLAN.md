# Working Capital Desk — Blueprint + Plan
Problem rank 1: India MSME working capital trap. Rs8.1L cr delayed payments, 73-day avg collection, Rs25-30L cr credit gap, 14% formal credit.
Promise: See cash gap 13 weeks early, unblock stuck money before salary/rent day.
Users: MSME owner, finance/accounts. Free core, no paywall, start empty, private on-device, no bank login, no auto-send.
Screens: Dashboard (cash, stuck receivables, payables due, inventory lock, GST ITC blocked, gap alert, runway), 13-week forecast + what-if delay, Receivables + chase draft, Payables + 45-day flag, Inventory lock slow/dead, GST ITC tracker, Action queue by cash impact, Report PDF/CSV, Settings export/import/delete.
Math: deterministic, assumptions labelled, not financial advice.
Libraries: Lucide, Recharts, jsPDF, Tailwind.
Plan: D0 build+verify+GitHub. D1-3 landing/outreach to MSME owners/CAs. D4-14 interviews/pilots, measure forecast use + cash unblocked self-reported. Gate: 10 weekly users or pivot/merge into Payment Recovery Desk.
Risks: data entry burden, Tally/Zoho overlap, trust. Mitigation: CSV import P1, 5-minute setup, empty start.

## Perfect execution plan
Design: fintech gradient hero, count-up cash gap, date header, floating pill nav, bottom-sheet forms, severity pills, progress bars, Recharts forecast, illustrated empty state, reduced-motion safe.
Quality gates: empty start, forecast math unit checks, what-if delay, CRUD all modules, PDF/CSV, export/import/delete, mobile overflow 0, no console errors, accessibility labels.
Launch: GitHub repo + README screenshots description, landing copy, outreach pack MSME/CA, pilot scorecard.
