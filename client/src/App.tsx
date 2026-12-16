import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import {
  AlertTriangle, ArrowDownCircle, ArrowUpCircle, Banknote, Boxes, CalendarRange,
  CheckCircle2, ClipboardCopy, Download, FileText, Gauge, Landmark, LayoutDashboard,
  ListChecks, Pencil, Plus, Receipt, Settings as SettingsIcon, Trash2, TrendingDown,
  Upload, Wallet, X,
} from "lucide-react";
import {
  Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type Receivable = State["receivables"][number];
type Payable = State["payables"][number];
type Inventory = State["inventory"][number];
type Gst = State["gst"][number];
type Tab = "dashboard" | "forecast" | "receivables" | "payables" | "inventory" | "gst" | "actions" | "reports" | "settings";

/* ---------- date + money helpers (deterministic) ---------- */
const DAY = 86400000;
function parseDate(s: string): Date { return new Date(`${s}T00:00:00`); }
function toStr(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function todayStr(): string { return toStr(new Date()); }
function addDays(s: string, n: number): string { return toStr(new Date(parseDate(s).getTime() + n * DAY)); }
function diffDays(a: string, b: string): number { return Math.round((parseDate(a).getTime() - parseDate(b).getTime()) / DAY); }
function fmtDate(s: string | null): string {
  if (!s) return "—";
  return parseDate(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
function mondayOf(s: string): string {
  const d = parseDate(s);
  const dow = (d.getDay() + 6) % 7;
  return toStr(new Date(d.getTime() - dow * DAY));
}
export function inr(n: number): string {
  const sign = n < 0 ? "−" : "";
  const abs = Math.abs(n);
  return `${sign}₹${abs.toLocaleString("en-IN", { maximumFractionDigits: abs % 1 === 0 ? 0 : 2 })}`;
}
function compact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e7) return `${n < 0 ? "−" : ""}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${n < 0 ? "−" : ""}₹${(abs / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `${n < 0 ? "−" : ""}₹${(abs / 1e3).toFixed(1)}k`;
  return inr(n);
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/* Animated count-up for hero figures (respects reduced motion). */
function useCountUp(target: number, ms = 750): number {
  const [value, setValue] = useState(0);
  const prev = useRef(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setValue(target); prev.current = target; return; }
    const from = prev.current;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min((now - start) / ms, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const v = from + (target - from) * eased;
      setValue(v);
      if (t < 1) raf = requestAnimationFrame(tick); else prev.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}

/* ---------- forecast engine ---------- */
interface Week {
  idx: number; start: string; end: string; label: string;
  recIn: number; payOut: number; otherIn: number; otherOut: number;
  totalIn: number; totalOut: number; opening: number; closing: number; note: string;
}
function buildForecast(state: State, delayDays: number): Week[] {
  const start0 = mondayOf(todayStr());
  const adj = new Map(state.forecastWeeks.map((w) => [w.weekStart, w]));
  const weeks: Week[] = [];
  let opening = state.settings.cashToday;
  for (let i = 0; i < 13; i++) {
    const start = addDays(start0, i * 7);
    const end = addDays(start, 6);
    let recIn = 0;
    for (const r of state.receivables) {
      if (r.status === "paid") continue;
      const outstanding = r.amount - r.received;
      if (outstanding <= 0) continue;
      const base = r.promiseDate ?? r.dueDate;
      const expected = addDays(base < todayStr() ? todayStr() : base, delayDays);
      const idx = expected < start0 ? 0 : Math.floor(diffDays(expected, start0) / 7);
      if (idx === i) recIn += outstanding;
    }
    let payOut = 0;
    for (const p of state.payables) {
      if (p.status === "paid") continue;
      const outstanding = p.amount - p.paid;
      if (outstanding <= 0) continue;
      const idx = p.dueDate < start0 ? 0 : Math.floor(diffDays(p.dueDate, start0) / 7);
      if (idx === i) payOut += outstanding;
    }
    const a = adj.get(start);
    const otherIn = state.settings.weeklyOtherIn + (a?.otherIn ?? 0);
    const otherOut = state.settings.weeklyOtherOut + (a?.otherOut ?? 0);
    const totalIn = recIn + otherIn;
    const totalOut = payOut + otherOut;
    const closing = opening + totalIn - totalOut;
    weeks.push({
      idx: i, start, end,
      label: parseDate(start).toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      recIn, payOut, otherIn, otherOut, totalIn, totalOut, opening, closing,
      note: a?.note ?? "",
    });
    opening = closing;
  }
  return weeks;
}

function metrics(state: State) {
  const today = todayStr();
  const openRec = state.receivables.filter((r) => r.status !== "paid" && r.amount - r.received > 0);
  const openPay = state.payables.filter((p) => p.status !== "paid" && p.amount - p.paid > 0);
  const recTotal = sum(openRec.map((r) => r.amount - r.received));
  const recOverdue = sum(openRec.filter((r) => r.dueDate < today).map((r) => r.amount - r.received));
  const recDue30 = sum(openRec.filter((r) => (r.promiseDate ?? r.dueDate) <= addDays(today, 30)).map((r) => r.amount - r.received));
  const payTotal = sum(openPay.map((p) => p.amount - p.paid));
  const payDue7 = sum(openPay.filter((p) => p.dueDate <= addDays(today, 7)).map((p) => p.amount - p.paid));
  const payDue30 = sum(openPay.filter((p) => p.dueDate <= addDays(today, 30)).map((p) => p.amount - p.paid));
  const invValue = (i: Inventory) => i.quantity * i.unitValue;
  const invTotal = sum(state.inventory.map(invValue));
  const invSlow = sum(state.inventory.filter((i) => diffDays(today, i.receivedDate) >= state.settings.slowDays && diffDays(today, i.receivedDate) < state.settings.deadDays).map(invValue));
  const invDead = sum(state.inventory.filter((i) => diffDays(today, i.receivedDate) >= state.settings.deadDays).map(invValue));
  const itcBlocked = sum(state.gst.map((g) => Math.max(g.claimed - g.in2b, 0)));
  const weeks = buildForecast(state, 0);
  const firstNegative = weeks.find((w) => w.closing < 0);
  const minClosing = Math.min(...weeks.map((w) => w.closing));
  const totalOut13 = sum(weeks.map((w) => w.totalOut));
  const dailyOut = totalOut13 / 91;
  const runwayDays = dailyOut > 0 ? Math.floor(Math.max(state.settings.cashToday, 0) / dailyOut) : null;
  const gap30 = Math.max(payDue30 + state.settings.weeklyOtherOut * 4 - state.settings.cashToday - recDue30, 0);
  const stuckTotal = recOverdue + invSlow + invDead + itcBlocked;
  return { today, openRec, openPay, recTotal, recOverdue, recDue30, payTotal, payDue7, payDue30, invTotal, invSlow, invDead, itcBlocked, weeks, firstNegative, minClosing, runwayDays, gap30, stuckTotal };
}
type Metrics = ReturnType<typeof metrics>;

/* ---------- small UI ---------- */
function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 ${className}`}>{children}</section>;
}
function Flag({ tone, children }: { tone: "red" | "amber" | "green" | "dim"; children: ReactNode }) {
  const cls = tone === "red" ? "bg-[var(--red-bg)] text-[var(--red)]"
    : tone === "amber" ? "bg-[var(--amber-bg)] text-[var(--amber)]"
    : tone === "green" ? "bg-[var(--green-bg)] text-[var(--accent)]"
    : "bg-[var(--surface2)] text-[var(--dim)]";
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{children}</span>;
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold tracking-wide text-[var(--dim)] uppercase">{label}</span>
      {children}
    </label>
  );
}
const inputCls = "w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]";
const btnPrimary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)] disabled:opacity-50";
const btnGhost = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-semibold text-[var(--text)] disabled:opacity-50";
const btnSmall = "inline-flex min-h-9 items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-sm font-semibold text-[var(--text)]";

function EmptyState({ title, body, actionLabel, onAction }: { title: string; body: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-10 text-center">
      <svg aria-hidden="true" viewBox="0 0 120 72" className="mx-auto mb-3 h-16 w-auto opacity-90">
        <rect x="18" y="10" width="84" height="54" rx="6" fill="var(--surface2)" stroke="var(--border)" />
        <line x1="30" y1="24" x2="90" y2="24" stroke="var(--border)" strokeWidth="3" strokeLinecap="round" />
        <line x1="30" y1="36" x2="74" y2="36" stroke="var(--border)" strokeWidth="3" strokeLinecap="round" />
        <line x1="30" y1="48" x2="82" y2="48" stroke="var(--border)" strokeWidth="3" strokeLinecap="round" />
        <circle cx="92" cy="52" r="13" fill="var(--accent)" />
        <text x="92" y="58" textAnchor="middle" fontSize="15" fontWeight="800" fill="var(--on-accent)">₹</text>
      </svg>
      <p className="text-lg font-bold tracking-tight">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">{body}</p>
      {actionLabel && onAction && (
        <button type="button" className={`${btnPrimary} mt-4`} onClick={onAction}><Plus size={18} />{actionLabel}</button>
      )}
    </div>
  );
}
function ConfirmDelete({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const [arming, setArming] = useState(false);
  if (!arming) return <button type="button" className={btnSmall} aria-label={label} onClick={() => setArming(true)}><Trash2 size={15} />Delete</button>;
  return (
    <span className="inline-flex gap-1">
      <button type="button" className="inline-flex min-h-9 items-center rounded-lg bg-[var(--red)] px-2.5 py-1 text-sm font-bold text-white" aria-label={`Confirm ${label}`} onClick={onConfirm}>Confirm delete</button>
      <button type="button" className={btnSmall} aria-label="Cancel delete" onClick={() => setArming(false)}><X size={15} /></button>
    </span>
  );
}
function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "red" | "amber" | "green" }) {
  const color = tone === "red" ? "text-[var(--red)]" : tone === "amber" ? "text-[var(--amber)]" : tone === "green" ? "text-[var(--accent)]" : "";
  return (
    <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <p className="text-xs font-semibold tracking-wide text-[var(--dim)] uppercase">{label}</p>
      <p className={`num mt-1 text-xl font-bold break-words ${color}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-[var(--dim)]">{sub}</p>}
    </div>
  );
}

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard size={16} /> },
  { id: "forecast", label: "13-Week Forecast", icon: <CalendarRange size={16} /> },
  { id: "receivables", label: "Receivables", icon: <ArrowDownCircle size={16} /> },
  { id: "payables", label: "Payables", icon: <ArrowUpCircle size={16} /> },
  { id: "inventory", label: "Inventory Lock", icon: <Boxes size={16} /> },
  { id: "gst", label: "GST ITC", icon: <Landmark size={16} /> },
  { id: "actions", label: "Actions", icon: <ListChecks size={16} /> },
  { id: "reports", label: "Reports", icon: <FileText size={16} /> },
  { id: "settings", label: "Settings", icon: <SettingsIcon size={16} /> },
];

export function App() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("dashboard");
  const [notice, setNotice] = useState("");
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (nav && active) nav.scrollTo({ left: active.offsetLeft - nav.clientWidth / 2 + active.clientWidth / 2, behavior: "smooth" });
  }, [tab]);
  const stateQ = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const onError = (e: unknown) => setNotice(e instanceof Error ? e.message : "Something failed. Please retry.");

  if (stateQ.isPending) {
    return <div className="min-h-screen bg-[var(--bg)] p-6 text-[var(--text)]"><SafeAreaTopScrim backgroundColor="var(--bg)" /><p className="pt-16 text-center text-[var(--dim)]">Opening your cash desk…</p></div>;
  }
  if (stateQ.error || !stateQ.data) {
    return (
      <div className="min-h-screen bg-[var(--bg)] p-6 text-[var(--text)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <p className="pt-16 text-center font-semibold">Could not load your desk.</p>
        <div className="mt-4 text-center"><button type="button" className={btnPrimary} onClick={() => stateQ.refetch()}>Retry</button></div>
      </div>
    );
  }
  const state = stateQ.data;
  const m = metrics(state);
  const go = (t: Tab) => { setTab(t); window.scrollTo({ top: 0 }); };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)]/95 pt-safe backdrop-blur">
        <div className="mx-auto max-w-6xl px-4">
          <div className="flex items-center justify-between gap-3 py-2.5">
            <p className="min-w-0 truncate font-bold">{state.settings.businessName || "Working Capital Desk"}</p>
            <button type="button" onClick={() => go("dashboard")} aria-label="Cash today, go to dashboard"
              className="num shrink-0 rounded-full bg-[var(--ink)] px-3 py-1.5 text-sm font-bold text-[var(--on-ink)]">
              Cash {compact(state.settings.cashToday)}
            </button>
          </div>

        </div>
      </header>

      <nav ref={navRef} aria-label="Desk sections" className="fixed inset-x-3 bottom-safe-offset-3 z-30 mx-auto flex max-w-3xl gap-1 overflow-x-auto rounded-full border border-[var(--border)] bg-[var(--surface)]/95 p-1.5 shadow-[0_10px_36px_rgba(11,42,46,0.22)] backdrop-blur sm:inset-x-6">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => go(t.id)} aria-pressed={tab === t.id}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${tab === t.id ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
            {t.icon}{t.label}
            {t.id === "actions" && actionItems(state, m).length > 0 && (
              <span className="num rounded-full bg-[var(--red)] px-1.5 text-xs font-bold text-white">{actionItems(state, m).length}</span>
            )}
          </button>
        ))}
      </nav>

      <main className="mx-auto max-w-6xl px-4 pt-4 pb-32">
        {notice && (
          <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm font-medium">
            <span>{notice}</span>
            <button type="button" aria-label="Dismiss message" onClick={() => setNotice("")}><X size={16} /></button>
          </div>
        )}
        {tab === "dashboard" && <Dashboard state={state} m={m} go={go} invalidate={invalidate} onError={onError} setNotice={setNotice} />}
        {tab === "forecast" && <Forecast state={state} m={m} invalidate={invalidate} onError={onError} setNotice={setNotice} />}
        {tab === "receivables" && <Receivables state={state} m={m} invalidate={invalidate} onError={onError} setNotice={setNotice} />}
        {tab === "payables" && <Payables state={state} m={m} invalidate={invalidate} onError={onError} setNotice={setNotice} />}
        {tab === "inventory" && <InventoryScreen state={state} m={m} invalidate={invalidate} onError={onError} setNotice={setNotice} />}
        {tab === "gst" && <GstScreen state={state} m={m} invalidate={invalidate} onError={onError} setNotice={setNotice} />}
        {tab === "actions" && <ActionsScreen state={state} m={m} go={go} setNotice={setNotice} />}
        {tab === "reports" && <Reports state={state} m={m} setNotice={setNotice} />}
        {tab === "settings" && <SettingsScreen state={state} invalidate={invalidate} onError={onError} setNotice={setNotice} go={go} />}
        <p className="mt-8 text-center text-xs text-[var(--dim)]">
          Free forever · No login · No bank connection · Nothing is sent automatically. Figures are your entries plus simple date math — not financial advice.
        </p>
      </main>
    </div>
  );
}

interface ScreenProps {
  state: State; m: Metrics;
  invalidate: () => void; onError: (e: unknown) => void; setNotice: (s: string) => void;
}

/* ---------- Dashboard ---------- */
function Dashboard({ state, m, go, invalidate, onError, setNotice }: ScreenProps & { go: (t: Tab) => void }) {
  const [cash, setCash] = useState(String(state.settings.cashToday || ""));
  const cashAnim = useCountUp(state.settings.cashToday);
  const stuckAnim = useCountUp(m.stuckTotal);
  const runwayAnim = useCountUp(m.runwayDays ?? 0);
  const saveCash = useMutation({
    mutationFn: async () => api.saveSettings({ ...state.settings, cashToday: Number(cash) || 0 }),
    onSuccess: () => { invalidate(); setNotice("Cash today updated. Forecast recalculated."); },
    onError,
  });
  const empty = state.receivables.length === 0 && state.payables.length === 0 && state.inventory.length === 0 && state.gst.length === 0;
  const verdict = m.firstNegative
    ? { tone: "red" as const, title: `Cash gap in week of ${fmtDate(m.firstNegative.start)}`, body: `Forecast closing falls to ${inr(m.firstNegative.closing)} that week if dates hold. Lowest point in 13 weeks: ${inr(m.minClosing)}.` }
    : m.gap30 > 0
      ? { tone: "amber" as const, title: `Tight next 30 days — ${inr(m.gap30)} short on paper`, body: "Payables due in 30 days plus weekly running costs are more than cash plus collections expected in 30 days." }
      : { tone: "green" as const, title: "No cash gap in the next 13 weeks", body: `Lowest forecast closing balance is ${inr(m.minClosing)} if customers pay on promise/due dates.` };

  return (
    <div className="space-y-4">
      <section className="relative overflow-hidden rounded-[calc(var(--radius)+6px)] bg-[var(--ink)] p-5 text-[var(--on-ink)] shadow-[0_16px_44px_rgba(11,42,46,0.28)] sm:p-7">
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 -right-16 h-64 w-64 rounded-full bg-[var(--accent)] opacity-20 blur-3xl" />
        <div className="relative">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-bold tracking-widest uppercase opacity-70">Will the cash hold?</p>
          {!empty && <span className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${verdict.tone === "red" ? "bg-[var(--red)] text-white" : verdict.tone === "amber" ? "bg-[var(--amber)] text-white" : "bg-[var(--accent)] text-[var(--on-accent)]"}`}>{verdict.tone === "red" ? "● Cash gap ahead" : verdict.tone === "amber" ? "● Tight 30 days" : "● Healthy 13 weeks"}</span>}
        </div>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">{empty ? "Start with today's cash" : verdict.title}</h1>
        <p className="mt-1 max-w-2xl text-sm opacity-85">
          {empty
            ? "Enter cash in hand/bank today, then add what customers owe you and what you must pay. The desk builds your 13-week cash picture from those dates — nothing is pre-filled."
            : verdict.body}
        </p>
        <div className="mt-4 grid grid-cols-3 gap-3">
          <div><p className="text-xs uppercase opacity-70">Cash today</p><p className="num text-2xl font-extrabold sm:text-3xl">{compact(Math.round(cashAnim))}</p></div>
          <div><p className="text-xs uppercase opacity-70">Runway</p><p className="num text-2xl font-extrabold sm:text-3xl">{m.runwayDays === null ? "—" : `${Math.round(runwayAnim)} days`}</p></div>
          <div><p className="text-xs uppercase opacity-70">Money stuck</p><p className="num text-2xl font-extrabold sm:text-3xl">{compact(Math.round(stuckAnim))}</p></div>
        </div>
        {m.runwayDays !== null && (
          <div className="mt-3" aria-hidden="true">
            <div className="h-2 overflow-hidden rounded-full bg-white/15">
              <div className={`h-full rounded-full transition-all duration-700 ${m.runwayDays < 14 ? "bg-[var(--red)]" : m.runwayDays < 45 ? "bg-[var(--amber)]" : "bg-[var(--accent)]"}`} style={{ width: `${Math.min((m.runwayDays / 91) * 100, 100)}%` }} />
            </div>
            <div className="num mt-1 flex justify-between text-[11px] opacity-60"><span>0</span><span>runway vs 91-day horizon</span><span>91d</span></div>
          </div>
        )}
        <p className="mt-2 text-xs opacity-70">Runway = cash today ÷ average daily outflow over the next 13 weeks. Money stuck = overdue receivables + slow/dead stock + blocked GST ITC.</p>
        <form className="mt-4 flex flex-wrap gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); saveCash.mutate(); }}>
          <label className="sr-only" htmlFor="cash-today">Cash today in rupees</label>
          <input {...FIELDS.saveSettings.cashToday} id="cash-today" aria-label="Cash today in rupees" inputMode="decimal" type="number" step="any" className="num min-h-11 w-44 rounded-lg border border-white/30 bg-white/10 px-3 py-2 text-base text-white placeholder:text-white/60"
            placeholder="Cash today ₹" value={cash} onChange={(e) => setCash(e.target.value)} />
          <button type="submit" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 font-bold text-[var(--on-accent)]" disabled={saveCash.isPending}>
            <Wallet size={17} />Update cash
          </button>
        </form>
        </div>
      </section>

      {empty ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <EmptyState title="1 · Who owes you money?" body="Add customer invoices with due dates. Overdue money and chase drafts appear automatically." actionLabel="Add receivable" onAction={() => go("receivables")} />
          <EmptyState title="2 · What must you pay?" body="Add supplier bills, salary or rent as payables with due dates and priority." actionLabel="Add payable" onAction={() => go("payables")} />
          <EmptyState title="3 · Stock locking cash?" body="Add inventory with received dates to flag slow and dead stock value." actionLabel="Add inventory" onAction={() => go("inventory")} />
          <EmptyState title="4 · GST credit blocked?" body="Track ITC claimed vs GSTR-2B so blocked credit gets a supplier follow-up." actionLabel="Add GST ITC" onAction={() => go("gst")} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Receivables open" value={compact(m.recTotal)} sub={`${m.openRec.length} invoices · ${compact(m.recOverdue)} overdue`} tone={m.recOverdue > 0 ? "red" : undefined} />
            <Stat label="Payables due" value={compact(m.payTotal)} sub={`${compact(m.payDue7)} in 7 days · ${compact(m.payDue30)} in 30 days`} tone={m.payDue7 > state.settings.cashToday ? "amber" : undefined} />
            <Stat label="Inventory lock" value={compact(m.invTotal)} sub={`${compact(m.invSlow)} slow · ${compact(m.invDead)} dead`} tone={m.invDead > 0 ? "amber" : undefined} />
            <Stat label="GST ITC blocked" value={compact(m.itcBlocked)} sub="Claimed but not in GSTR-2B" tone={m.itcBlocked > 0 ? "amber" : undefined} />
          </div>

          {m.gap30 > 0 && (
            <div className="flex gap-3 rounded-[var(--radius)] border border-[var(--amber)] bg-[var(--amber-bg)] p-4">
              <AlertTriangle className="mt-0.5 shrink-0 text-[var(--amber)]" size={20} />
              <div className="text-sm">
                <p className="font-bold">Cash-gap alert (next 30 days): {inr(m.gap30)}</p>
                <p>Assumption: collections land on promise/due dates; running costs use your weekly other-out figure × 4. Pull one collection forward or push one payable to close it — see Actions, ranked by cash impact.</p>
                <button type="button" className={`${btnSmall} mt-2 bg-[var(--surface)]`} onClick={() => go("actions")}>Open today's actions</button>
              </div>
            </div>
          )}

          <Card>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-bold"><Gauge size={18} />13-week closing cash</h2>
              <button type="button" className={btnSmall} onClick={() => go("forecast")}>Open forecast + what-if</button>
            </div>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={m.weeks} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--dim)" }} interval={2} />
                  <YAxis tickFormatter={(v: number) => compact(v)} tick={{ fontSize: 11, fill: "var(--dim)" }} width={64} />
                  <Tooltip formatter={(v: number | string) => inr(Number(v))} labelFormatter={(l: string) => `Week of ${l}`} />
                  <ReferenceLine y={0} stroke="var(--red)" />
                  <Area type="monotone" dataKey="closing" name="Closing cash" stroke="var(--accent)" fill="var(--accent)" fillOpacity={0.18} strokeWidth={2.5} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-1 text-xs text-[var(--dim)]">Overdue receivables/payables are placed in week 1. Edit weekly other in/out in Settings or per week in Forecast.</p>
          </Card>

          <div className="grid gap-3 sm:grid-cols-3">
            <button type="button" className={`${btnGhost} justify-start`} onClick={() => go("receivables")}><ArrowDownCircle size={18} />Chase {compact(m.recOverdue)} overdue</button>
            <button type="button" className={`${btnGhost} justify-start`} onClick={() => go("payables")}><ArrowUpCircle size={18} />Pay {compact(m.payDue7)} this week</button>
            <button type="button" className={`${btnGhost} justify-start`} onClick={() => go("reports")}><FileText size={18} />Download evidence report</button>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- Forecast ---------- */
function Forecast({ state, m, invalidate, onError, setNotice }: ScreenProps) {
  const [delay, setDelay] = useState(0);
  const [editWeek, setEditWeek] = useState<string | null>(null);
  const weeks = useMemo(() => buildForecast(state, delay), [state, delay]);
  const firstNeg = weeks.find((w) => w.closing < 0);
  const minClosing = Math.min(...weeks.map((w) => w.closing));
  const baseMin = m.minClosing;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">13-week cash forecast</h1>
        <p className="text-sm text-[var(--dim)]">Opening cash is your cash today. Collections land on promise date (or due date); overdue items sit in week 1. Weekly other in/out from Settings is added every week, plus any per-week extra you save below.</p>
      </div>

      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <label htmlFor="delay" className="font-bold">What if customers pay late?</label>
            <p className="text-sm text-[var(--dim)]">Shift every expected collection by <span className="num font-bold text-[var(--text)]">{delay} days</span>. Payables stay on their due dates.</p>
          </div>
          <div className="text-right">
            <p className="text-xs font-semibold tracking-wide text-[var(--dim)] uppercase">Lowest closing</p>
            <p className={`num text-2xl font-extrabold ${minClosing < 0 ? "text-[var(--red)]" : "text-[var(--accent)]"}`}>{compact(minClosing)}</p>
            {delay > 0 && <p className="num text-xs text-[var(--dim)]">vs {compact(baseMin)} with no delay</p>}
          </div>
        </div>
        <input id="delay" type="range" min={0} max={60} step={1} value={delay}
          aria-label="Customer payment delay in days"
          onChange={(e) => setDelay(Number(e.target.value))} className="mt-3 w-full accent-[var(--accent)]" />
        <div className="num flex justify-between text-xs text-[var(--dim)]"><span>On time</span><span>+15d</span><span>+30d</span><span>+45d</span><span>+60d</span></div>
        {firstNeg
          ? <p className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--red-bg)] px-3 py-2 text-sm font-semibold text-[var(--red)]"><TrendingDown size={17} />Cash goes negative in week of {fmtDate(firstNeg.start)} ({inr(firstNeg.closing)}).{delay > 0 ? " That is the cost of this delay." : ""}</p>
          : <p className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--green-bg)] px-3 py-2 text-sm font-semibold text-[var(--accent)]"><CheckCircle2 size={17} />Closing cash stays positive for all 13 weeks{delay > 0 ? ` even with a ${delay}-day collection delay` : ""}.</p>}
      </Card>

      <Card>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={weeks} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--dim)" }} interval={1} />
              <YAxis tickFormatter={(v: number) => compact(v)} tick={{ fontSize: 11, fill: "var(--dim)" }} width={64} />
              <Tooltip formatter={(v: number | string) => inr(Number(v))} labelFormatter={(l: string) => `Week of ${l}`} />
              <ReferenceLine y={0} stroke="var(--red)" />
              <Bar dataKey="totalIn" name="Cash in" fill="var(--accent)" radius={[3, 3, 0, 0]} />
              <Bar dataKey="totalOut" name="Cash out" fill="var(--amber)" radius={[3, 3, 0, 0]} />
              <Line type="monotone" dataKey="closing" name="Closing cash" stroke="var(--ink)" strokeWidth={2.5} dot={{ r: 2.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-1 text-xs text-[var(--dim)]">Green bars cash in · amber bars cash out · dark line closing balance.</p>
      </Card>

      <div className="space-y-2">
        {weeks.map((w) => (
          <Card key={w.start} className={w.closing < 0 ? "border-[var(--red)]" : ""}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-bold">Week {w.idx + 1} <span className="font-medium text-[var(--dim)]">· {fmtDate(w.start)} – {fmtDate(w.end)}</span></p>
              <p className={`num text-lg font-extrabold ${w.closing < 0 ? "text-[var(--red)]" : ""}`}>{inr(w.closing)} <span className="text-xs font-semibold text-[var(--dim)]">closing</span></p>
            </div>
            <dl className="num mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
              <div><dt className="text-xs text-[var(--dim)]">Opening</dt><dd className="font-semibold">{compact(w.opening)}</dd></div>
              <div><dt className="text-xs text-[var(--dim)]">In (collections {compact(w.recIn)} + other {compact(w.otherIn)})</dt><dd className="font-semibold text-[var(--accent)]">+{compact(w.totalIn)}</dd></div>
              <div><dt className="text-xs text-[var(--dim)]">Out (payables {compact(w.payOut)} + other {compact(w.otherOut)})</dt><dd className="font-semibold text-[var(--amber)]">−{compact(w.totalOut)}</dd></div>
              <div><dt className="text-xs text-[var(--dim)]">Net</dt><dd className={`font-semibold ${w.totalIn - w.totalOut < 0 ? "text-[var(--red)]" : ""}`}>{w.totalIn - w.totalOut < 0 ? "−" : "+"}{compact(Math.abs(w.totalIn - w.totalOut))}</dd></div>
            </dl>
            {w.note && <p className="mt-1 text-sm text-[var(--dim)]">Note: {w.note}</p>}
            {editWeek === w.start
              ? <WeekEditForm state={state} weekStart={w.start} invalidate={invalidate} onError={onError} setNotice={setNotice} done={() => setEditWeek(null)} />
              : <button type="button" className={`${btnSmall} mt-2`} aria-label={`Edit extra cash for week of ${fmtDate(w.start)}`} onClick={() => setEditWeek(w.start)}><Pencil size={14} />Extra in/out this week</button>}
          </Card>
        ))}
      </div>
      <p className="text-xs text-[var(--dim)]">Assumptions, stated plainly: no new sales beyond receivables you entered; no interest, tax or loan EMI unless you add them as payables or weekly other-out; a promise date overrides the due date. This is planning math, not a guarantee or financial advice.</p>
    </div>
  );
}

function WeekEditForm({ state, weekStart, invalidate, onError, setNotice, done }: {
  state: State; weekStart: string; invalidate: () => void;
  onError: (e: unknown) => void; setNotice: (s: string) => void; done: () => void;
}) {
  const existing = state.forecastWeeks.find((w) => w.weekStart === weekStart);
  const [otherIn, setOtherIn] = useState(String(existing?.otherIn || ""));
  const [otherOut, setOtherOut] = useState(String(existing?.otherOut || ""));
  const [note, setNote] = useState(existing?.note ?? "");
  const save = useMutation({
    mutationFn: async () => api.upsertForecastWeek({ weekStart, otherIn: Number(otherIn) || 0, otherOut: Number(otherOut) || 0, note }),
    onSuccess: () => { invalidate(); setNotice(`Extra cash saved for week of ${fmtDate(weekStart)}.`); done(); },
    onError,
  });
  return (
    <form className="mt-3 grid gap-3 border-t border-[var(--border)] pt-3 sm:grid-cols-3"
      onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
      <Field label="Extra cash in ₹"><input {...FIELDS.upsertForecastWeek.otherIn} aria-label="Extra cash in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={otherIn} onChange={(e) => setOtherIn(e.target.value)} /></Field>
      <Field label="Extra cash out ₹"><input {...FIELDS.upsertForecastWeek.otherOut} aria-label="Extra cash out rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={otherOut} onChange={(e) => setOtherOut(e.target.value)} /></Field>
      <Field label="Note"><input {...FIELDS.upsertForecastWeek.note} aria-label="Week note" className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. GST payment, advance expected" /></Field>
      <div className="flex gap-2 sm:col-span-3">
        <button type="submit" className={btnPrimary} disabled={save.isPending}>Save week</button>
        <button type="button" className={btnGhost} onClick={done}>Cancel</button>
      </div>
    </form>
  );
}

/* ---------- Receivables ---------- */
function chaseDraft(state: State, r: Receivable): string {
  const outstanding = r.amount - r.received;
  const late = diffDays(todayStr(), r.dueDate);
  const biz = state.settings.businessName ? ` from ${state.settings.businessName}` : "";
  return [
    `Hello ${r.customer} team,`,
    ``,
    `A gentle reminder${biz} for invoice ${r.invoiceNo || "(no number)"} of ${inr(r.amount)}${r.received > 0 ? `, of which ${inr(outstanding)} is still outstanding` : ""}. It was due on ${fmtDate(r.dueDate)}${late > 0 ? ` (${late} days ago)` : ""}.`,
    r.promiseDate ? `As discussed, payment was promised by ${fmtDate(r.promiseDate)}. Please confirm it will be released by then.` : `Please confirm the payment date so we can plan our commitments.`,
    ``,
    `If payment is already processed, please share the UTR/reference and ignore this note. Thank you.`,
  ].join("\n");
}

async function copyText(text: string, setNotice: (s: string) => void, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    setNotice(`${label} copied. Paste it in WhatsApp/email yourself — nothing is sent automatically.`);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand("copy"); ta.remove();
    setNotice(`${label} copied. Paste it yourself — nothing is sent automatically.`);
  }
}

function Receivables({ state, m, invalidate, onError, setNotice }: ScreenProps) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Receivable | null>(null);
  const [filter, setFilter] = useState<"open" | "overdue" | "paid" | "all">("open");
  const del = useMutation({ mutationFn: async (id: number) => api.deleteReceivable({ id }), onSuccess: () => { invalidate(); setNotice("Receivable deleted."); }, onError });
  const today = todayStr();
  const rows = state.receivables.filter((r) =>
    filter === "all" ? true : filter === "paid" ? r.status === "paid" : filter === "overdue" ? r.status !== "paid" && r.dueDate < today : r.status !== "paid");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Receivables — money stuck with customers</h1>
          <p className="num text-sm text-[var(--dim)]">Open {inr(m.recTotal)} · Overdue {inr(m.recOverdue)} · Expected in 30 days {inr(m.recDue30)}</p>
        </div>
        <button type="button" className={btnPrimary} onClick={() => { setAdding(!adding); setEditing(null); }}><Plus size={18} />Add receivable</button>
      </div>
      {(adding || editing) && (
        <ReceivableForm key={editing?.id ?? "new"} initial={editing} invalidate={invalidate} onError={onError} setNotice={setNotice}
          done={() => { setAdding(false); setEditing(null); }} />
      )}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Receivable filter">
        {(["open", "overdue", "paid", "all"] as const).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
            className={`min-h-10 rounded-full px-3 py-1.5 text-sm font-semibold capitalize ${filter === f ? "bg-[var(--ink)] text-[var(--on-ink)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>{f}</button>
        ))}
      </div>
      {state.receivables.length === 0
        ? <EmptyState title="No receivables yet" body="Add your first customer invoice — customer, amount and due date are enough. Days late, forecast and chase draft are calculated for you." actionLabel="Add receivable" onAction={() => setAdding(true)} />
        : rows.length === 0
          ? <EmptyState title={`No ${filter} receivables`} body="Nothing matches this filter right now." />
          : (
            <div className="space-y-2">
              {rows.map((r) => {
                const outstanding = r.amount - r.received;
                const late = diffDays(today, r.dueDate);
                const promiseBroken = r.promiseDate !== null && r.promiseDate < today && r.status !== "paid";
                return (
                  <Card key={r.id}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold break-words">{r.customer} {r.invoiceNo && <span className="num font-medium text-[var(--dim)]">· {r.invoiceNo}</span>}</p>
                        <p className="text-sm text-[var(--dim)]">Invoiced {fmtDate(r.invoiceDate)} · Due {fmtDate(r.dueDate)}{r.promiseDate ? ` · Promised ${fmtDate(r.promiseDate)}` : ""}</p>
                      </div>
                      <div className="text-right">
                        <p className="num text-lg font-extrabold">{inr(outstanding)}</p>
                        {r.received > 0 && <p className="num text-xs text-[var(--dim)]">of {inr(r.amount)} · {inr(r.received)} received</p>}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {r.status === "paid" ? <Flag tone="green"><CheckCircle2 size={13} />Paid</Flag>
                        : late > 0 ? <Flag tone="red">{late} days late</Flag>
                        : late === 0 ? <Flag tone="amber">Due today</Flag>
                        : <Flag tone="dim">Due in {-late} days</Flag>}
                      {promiseBroken && <Flag tone="red">Promise date passed</Flag>}
                      {r.received > 0 && r.status !== "paid" && <Flag tone="amber">Part-paid</Flag>}
                    </div>
                    {r.notes && <p className="mt-2 text-sm text-[var(--dim)]">{r.notes}</p>}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {r.status !== "paid" && (
                        <button type="button" className={btnSmall} aria-label={`Copy chase draft for ${r.customer}`}
                          onClick={() => copyText(chaseDraft(state, r), setNotice, "Chase draft")}>
                          <ClipboardCopy size={15} />Copy chase draft
                        </button>
                      )}
                      <button type="button" className={btnSmall} aria-label={`Edit receivable ${r.customer}`} onClick={() => { setEditing(r); setAdding(false); window.scrollTo({ top: 0 }); }}><Pencil size={15} />Edit</button>
                      <ConfirmDelete label={`Delete receivable ${r.customer}`} onConfirm={() => del.mutate(r.id)} />
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
    </div>
  );
}

function ReceivableForm({ initial, invalidate, onError, setNotice, done }: {
  initial: Receivable | null; invalidate: () => void;
  onError: (e: unknown) => void; setNotice: (s: string) => void; done: () => void;
}) {
  const [customer, setCustomer] = useState(initial?.customer ?? "");
  const [invoiceNo, setInvoiceNo] = useState(initial?.invoiceNo ?? "");
  const [amount, setAmount] = useState(initial ? String(initial.amount) : "");
  const [received, setReceived] = useState(initial ? String(initial.received) : "0");
  const [invoiceDate, setInvoiceDate] = useState(initial?.invoiceDate ?? todayStr());
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? addDays(todayStr(), 30));
  const [promiseDate, setPromiseDate] = useState(initial?.promiseDate ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: async () => api.upsertReceivable({
      id: initial?.id, customer, invoiceNo, amount: Number(amount), received: Number(received) || 0,
      invoiceDate, dueDate, promiseDate: promiseDate || null,
      status: initial?.status ?? "open", notes,
    }),
    onSuccess: () => { invalidate(); setNotice(initial ? "Receivable updated." : "Receivable added. Forecast updated."); done(); },
    onError,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!customer.trim()) { setError("Enter the customer name."); return; }
    if (!(Number(amount) > 0)) { setError("Enter an amount more than zero."); return; }
    if ((Number(received) || 0) > Number(amount)) { setError("Received cannot be more than the invoice amount."); return; }
    setError(""); save.mutate();
  };
  return (
    <Card>
      <h2 className="mb-3 font-bold">{initial ? "Edit receivable" : "Add receivable"}</h2>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
        <Field label="Customer *"><input {...FIELDS.upsertReceivable.customer} aria-label="Customer name" className={inputCls} value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="e.g. Sharma Auto Components" /></Field>
        <Field label="Invoice no."><input {...FIELDS.upsertReceivable.invoiceNo} aria-label="Invoice number" className={inputCls} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="INV-1042" /></Field>
        <Field label="Amount ₹ *"><input {...FIELDS.upsertReceivable.amount} aria-label="Invoice amount in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Already received ₹"><input {...FIELDS.upsertReceivable.received} aria-label="Already received in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={received} onChange={(e) => setReceived(e.target.value)} /></Field>
        <Field label="Invoice date"><input {...FIELDS.upsertReceivable.invoiceDate} aria-label="Invoice date" type="date" className={`${inputCls} num`} value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} /></Field>
        <Field label="Due date"><input {...FIELDS.upsertReceivable.dueDate} aria-label="Due date" type="date" className={`${inputCls} num`} value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
        <Field label="Promise date (if customer promised)"><input {...FIELDS.upsertReceivable.promiseDate} aria-label="Promise date" type="date" className={`${inputCls} num`} value={promiseDate} onChange={(e) => setPromiseDate(e.target.value)} /></Field>
        <Field label="Notes"><input {...FIELDS.upsertReceivable.notes} aria-label="Receivable notes" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. GRN pending at buyer" /></Field>
        {error && <p role="alert" className="text-sm font-semibold text-[var(--red)] sm:col-span-2">{error}</p>}
        <div className="flex gap-2 sm:col-span-2">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>{initial ? "Save changes" : "Save receivable"}</button>
          <button type="button" className={btnGhost} onClick={done}>Cancel</button>
        </div>
      </form>
    </Card>
  );
}

/* ---------- Payables ---------- */
function msmeFlag(p: Payable): string | null {
  if (!p.isMsme || p.status === "paid") return null;
  const age = diffDays(todayStr(), p.billDate);
  const terms = diffDays(p.dueDate, p.billDate);
  if (age > 45) return `MSME supplier · ${age} days since bill — check 45-day rule`;
  if (terms > 45) return `MSME supplier · ${terms}-day terms — check 45-day rule`;
  if (age >= 38) return `MSME supplier · day ${age} of 45`;
  return "MSME supplier";
}

function Payables({ state, m, invalidate, onError, setNotice }: ScreenProps) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Payable | null>(null);
  const [filter, setFilter] = useState<"open" | "week" | "paid" | "all">("open");
  const del = useMutation({ mutationFn: async (id: number) => api.deletePayable({ id }), onSuccess: () => { invalidate(); setNotice("Payable deleted."); }, onError });
  const today = todayStr();
  const rows = state.payables.filter((p) =>
    filter === "all" ? true : filter === "paid" ? p.status === "paid" : filter === "week" ? p.status !== "paid" && p.dueDate <= addDays(today, 7) : p.status !== "paid");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Payables — what must go out</h1>
          <p className="num text-sm text-[var(--dim)]">Open {inr(m.payTotal)} · Due in 7 days {inr(m.payDue7)} · Due in 30 days {inr(m.payDue30)}</p>
        </div>
        <button type="button" className={btnPrimary} onClick={() => { setAdding(!adding); setEditing(null); }}><Plus size={18} />Add payable</button>
      </div>
      {(adding || editing) && (
        <PayableForm key={editing?.id ?? "new"} initial={editing} invalidate={invalidate} onError={onError} setNotice={setNotice}
          done={() => { setAdding(false); setEditing(null); }} />
      )}
      <div className="flex flex-wrap gap-1" role="group" aria-label="Payable filter">
        {([["open", "Open"], ["week", "Due in 7 days"], ["paid", "Paid"], ["all", "All"]] as const).map(([f, label]) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
            className={`min-h-10 rounded-full px-3 py-1.5 text-sm font-semibold ${filter === f ? "bg-[var(--ink)] text-[var(--on-ink)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>{label}</button>
        ))}
      </div>
      {state.payables.length === 0
        ? <EmptyState title="No payables yet" body="Add supplier bills, salary, rent or EMI with due dates. Mark micro/small (MSME) suppliers to get the 45-day check flag." actionLabel="Add payable" onAction={() => setAdding(true)} />
        : rows.length === 0
          ? <EmptyState title="Nothing in this filter" body="No payables match right now." />
          : (
            <div className="space-y-2">
              {rows.map((p) => {
                const outstanding = p.amount - p.paid;
                const late = diffDays(today, p.dueDate);
                const msme = msmeFlag(p);
                return (
                  <Card key={p.id}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold break-words">{p.supplier} {p.billNo && <span className="num font-medium text-[var(--dim)]">· {p.billNo}</span>}</p>
                        <p className="text-sm text-[var(--dim)]">Bill {fmtDate(p.billDate)} · Due {fmtDate(p.dueDate)}</p>
                      </div>
                      <div className="text-right">
                        <p className="num text-lg font-extrabold">{inr(outstanding)}</p>
                        {p.paid > 0 && <p className="num text-xs text-[var(--dim)]">of {inr(p.amount)} · {inr(p.paid)} paid</p>}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {p.status === "paid" ? <Flag tone="green"><CheckCircle2 size={13} />Paid</Flag>
                        : late > 0 ? <Flag tone="red">{late} days overdue</Flag>
                        : late === 0 ? <Flag tone="amber">Due today</Flag>
                        : <Flag tone="dim">Due in {-late} days</Flag>}
                      <Flag tone={p.priority === "high" ? "red" : p.priority === "low" ? "dim" : "amber"}>{p.priority} priority</Flag>
                      {msme && <Flag tone={msme.includes("check") ? "red" : "dim"}>{msme}</Flag>}
                    </div>
                    {p.notes && <p className="mt-2 text-sm text-[var(--dim)]">{p.notes}</p>}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className={btnSmall} aria-label={`Edit payable ${p.supplier}`} onClick={() => { setEditing(p); setAdding(false); window.scrollTo({ top: 0 }); }}><Pencil size={15} />Edit</button>
                      <ConfirmDelete label={`Delete payable ${p.supplier}`} onConfirm={() => del.mutate(p.id)} />
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
      <p className="text-xs text-[var(--dim)]">MSME flag is a reminder to check the 45-day payment rule for micro/small suppliers (including tax disallowance risk) with your CA — it is not legal or tax advice.</p>
    </div>
  );
}

function PayableForm({ initial, invalidate, onError, setNotice, done }: {
  initial: Payable | null; invalidate: () => void;
  onError: (e: unknown) => void; setNotice: (s: string) => void; done: () => void;
}) {
  const [supplier, setSupplier] = useState(initial?.supplier ?? "");
  const [billNo, setBillNo] = useState(initial?.billNo ?? "");
  const [amount, setAmount] = useState(initial ? String(initial.amount) : "");
  const [paid, setPaid] = useState(initial ? String(initial.paid) : "0");
  const [billDate, setBillDate] = useState(initial?.billDate ?? todayStr());
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? addDays(todayStr(), 30));
  const [priority, setPriority] = useState<Payable["priority"]>(initial?.priority ?? "normal");
  const [isMsme, setIsMsme] = useState(initial?.isMsme ?? false);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: async () => api.upsertPayable({
      id: initial?.id, supplier, billNo, amount: Number(amount), paid: Number(paid) || 0,
      billDate, dueDate, priority, isMsme, status: initial?.status ?? "open", notes,
    }),
    onSuccess: () => { invalidate(); setNotice(initial ? "Payable updated." : "Payable added. Forecast updated."); done(); },
    onError,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!supplier.trim()) { setError("Enter the supplier / payee name."); return; }
    if (!(Number(amount) > 0)) { setError("Enter an amount more than zero."); return; }
    if ((Number(paid) || 0) > Number(amount)) { setError("Paid cannot be more than the bill amount."); return; }
    setError(""); save.mutate();
  };
  return (
    <Card>
      <h2 className="mb-3 font-bold">{initial ? "Edit payable" : "Add payable"}</h2>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
        <Field label="Supplier / payee *"><input {...FIELDS.upsertPayable.supplier} aria-label="Supplier name" className={inputCls} value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="e.g. Patel Steel Traders / Staff salary" /></Field>
        <Field label="Bill no."><input {...FIELDS.upsertPayable.billNo} aria-label="Bill number" className={inputCls} value={billNo} onChange={(e) => setBillNo(e.target.value)} /></Field>
        <Field label="Amount ₹ *"><input {...FIELDS.upsertPayable.amount} aria-label="Payable amount in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Already paid ₹"><input {...FIELDS.upsertPayable.paid} aria-label="Already paid in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={paid} onChange={(e) => setPaid(e.target.value)} /></Field>
        <Field label="Bill date"><input {...FIELDS.upsertPayable.billDate} aria-label="Bill date" type="date" className={`${inputCls} num`} value={billDate} onChange={(e) => setBillDate(e.target.value)} /></Field>
        <Field label="Due date"><input {...FIELDS.upsertPayable.dueDate} aria-label="Payable due date" type="date" className={`${inputCls} num`} value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
        <Field label="Priority">
          <select {...FIELDS.upsertPayable.priority} aria-label="Priority" className={inputCls} value={priority} onChange={(e) => setPriority(e.target.value as Payable["priority"])}>
            <option value="high">High — cannot slip</option>
            <option value="normal">Normal</option>
            <option value="low">Low — can negotiate</option>
          </select>
        </Field>
        <label className="flex items-center gap-3 self-end pb-1">
          <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={isMsme} onChange={(e) => setIsMsme(e.target.checked)} aria-label="Supplier is micro or small MSME" />
          <span className="text-sm font-semibold">Micro/small MSME supplier (45-day check)</span>
        </label>
        <Field label="Notes"><input {...FIELDS.upsertPayable.notes} aria-label="Payable notes" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {error && <p role="alert" className="text-sm font-semibold text-[var(--red)] sm:col-span-2">{error}</p>}
        <div className="flex gap-2 sm:col-span-2">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>{initial ? "Save changes" : "Save payable"}</button>
          <button type="button" className={btnGhost} onClick={done}>Cancel</button>
        </div>
      </form>
    </Card>
  );
}

/* ---------- Inventory ---------- */
function InventoryScreen({ state, m, invalidate, onError, setNotice }: ScreenProps) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Inventory | null>(null);
  const del = useMutation({ mutationFn: async (id: number) => api.deleteInventory({ id }), onSuccess: () => { invalidate(); setNotice("Inventory item deleted."); }, onError });
  const today = todayStr();
  const rows = [...state.inventory].sort((a, b) => diffDays(today, b.receivedDate) - diffDays(today, a.receivedDate));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Inventory lock — cash sitting in stock</h1>
          <p className="num text-sm text-[var(--dim)]">Total {inr(m.invTotal)} · Slow ({state.settings.slowDays}+ days) {inr(m.invSlow)} · Dead ({state.settings.deadDays}+ days) {inr(m.invDead)}</p>
        </div>
        <button type="button" className={btnPrimary} onClick={() => { setAdding(!adding); setEditing(null); }}><Plus size={18} />Add inventory</button>
      </div>
      {(adding || editing) && (
        <InventoryForm key={editing?.id ?? "new"} initial={editing} invalidate={invalidate} onError={onError} setNotice={setNotice}
          done={() => { setAdding(false); setEditing(null); }} />
      )}
      {state.inventory.length === 0
        ? <EmptyState title="No inventory tracked yet" body="Add stock with quantity, unit cost and received date. The desk flags slow and dead stock value automatically — thresholds are editable in Settings." actionLabel="Add inventory" onAction={() => setAdding(true)} />
        : (
          <div className="space-y-2">
            {rows.map((i) => {
              const days = diffDays(today, i.receivedDate);
              const value = i.quantity * i.unitValue;
              const flag = days >= state.settings.deadDays ? <Flag tone="red">Dead stock · {days} days</Flag>
                : days >= state.settings.slowDays ? <Flag tone="amber">Slow stock · {days} days</Flag>
                : <Flag tone="green">Moving · {days} days</Flag>;
              return (
                <Card key={i.id}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold break-words">{i.item} {i.sku && <span className="num font-medium text-[var(--dim)]">· {i.sku}</span>}</p>
                      <p className="num text-sm text-[var(--dim)]">{i.quantity.toLocaleString("en-IN")} × {inr(i.unitValue)} · received {fmtDate(i.receivedDate)}</p>
                    </div>
                    <p className="num text-lg font-extrabold">{inr(value)}</p>
                  </div>
                  <div className="mt-2">{flag}</div>
                  {i.notes && <p className="mt-2 text-sm text-[var(--dim)]">{i.notes}</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className={btnSmall} aria-label={`Edit inventory ${i.item}`} onClick={() => { setEditing(i); setAdding(false); window.scrollTo({ top: 0 }); }}><Pencil size={15} />Edit</button>
                    <ConfirmDelete label={`Delete inventory ${i.item}`} onConfirm={() => del.mutate(i.id)} />
                  </div>
                </Card>
              );
            })}
          </div>
        )}
    </div>
  );
}

function InventoryForm({ initial, invalidate, onError, setNotice, done }: {
  initial: Inventory | null; invalidate: () => void;
  onError: (e: unknown) => void; setNotice: (s: string) => void; done: () => void;
}) {
  const [item, setItem] = useState(initial?.item ?? "");
  const [sku, setSku] = useState(initial?.sku ?? "");
  const [quantity, setQuantity] = useState(initial ? String(initial.quantity) : "");
  const [unitValue, setUnitValue] = useState(initial ? String(initial.unitValue) : "");
  const [receivedDate, setReceivedDate] = useState(initial?.receivedDate ?? todayStr());
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState("");
  const value = (Number(quantity) || 0) * (Number(unitValue) || 0);
  const save = useMutation({
    mutationFn: async () => api.upsertInventory({
      id: initial?.id, item, sku, quantity: Number(quantity), unitValue: Number(unitValue), receivedDate, notes,
    }),
    onSuccess: () => { invalidate(); setNotice(initial ? "Inventory updated." : "Inventory added."); done(); },
    onError,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!item.trim()) { setError("Enter the item name."); return; }
    if (!(Number(quantity) > 0)) { setError("Enter a quantity more than zero."); return; }
    if (!(Number(unitValue) >= 0)) { setError("Enter the unit cost."); return; }
    setError(""); save.mutate();
  };
  return (
    <Card>
      <h2 className="mb-3 font-bold">{initial ? "Edit inventory" : "Add inventory"}</h2>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
        <Field label="Item *"><input {...FIELDS.upsertInventory.item} aria-label="Item name" className={inputCls} value={item} onChange={(e) => setItem(e.target.value)} placeholder="e.g. MS sheet 2mm" /></Field>
        <Field label="SKU / code"><input {...FIELDS.upsertInventory.sku} aria-label="SKU" className={inputCls} value={sku} onChange={(e) => setSku(e.target.value)} /></Field>
        <Field label="Quantity *"><input {...FIELDS.upsertInventory.quantity} aria-label="Quantity" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
        <Field label="Unit cost ₹"><input {...FIELDS.upsertInventory.unitValue} aria-label="Unit cost in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={unitValue} onChange={(e) => setUnitValue(e.target.value)} /></Field>
        <Field label="Received date"><input {...FIELDS.upsertInventory.receivedDate} aria-label="Received date" type="date" className={`${inputCls} num`} value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} /></Field>
        <div className="self-end pb-1"><p className="text-xs font-semibold tracking-wide text-[var(--dim)] uppercase">Locked value</p><p className="num text-xl font-extrabold">{inr(value)}</p></div>
        <Field label="Notes"><input {...FIELDS.upsertInventory.notes} aria-label="Inventory notes" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. bought for cancelled order" /></Field>
        {error && <p role="alert" className="text-sm font-semibold text-[var(--red)] sm:col-span-2">{error}</p>}
        <div className="flex gap-2 sm:col-span-2">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>{initial ? "Save changes" : "Save inventory"}</button>
          <button type="button" className={btnGhost} onClick={done}>Cancel</button>
        </div>
      </form>
    </Card>
  );
}

/* ---------- GST ITC ---------- */
const FOLLOW_LABEL: Record<Gst["followUp"], string> = {
  not_started: "Follow-up not started",
  asked_supplier: "Asked supplier",
  supplier_promised: "Supplier promised to file",
  resolved: "Resolved",
};
function GstScreen({ state, m, invalidate, onError, setNotice }: ScreenProps) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Gst | null>(null);
  const del = useMutation({ mutationFn: async (id: number) => api.deleteGst({ id }), onSuccess: () => { invalidate(); setNotice("GST ITC row deleted."); }, onError });
  const claimed = sum(state.gst.map((g) => g.claimed));
  const in2b = sum(state.gst.map((g) => g.in2b));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">GST ITC tracker — credit blocked in GSTR-2B</h1>
          <p className="num text-sm text-[var(--dim)]">Claimed {inr(claimed)} · In GSTR-2B {inr(in2b)} · Blocked {inr(m.itcBlocked)}</p>
        </div>
        <button type="button" className={btnPrimary} onClick={() => { setAdding(!adding); setEditing(null); }}><Plus size={18} />Add ITC row</button>
      </div>
      {(adding || editing) && (
        <GstForm key={editing?.id ?? "new"} initial={editing} invalidate={invalidate} onError={onError} setNotice={setNotice}
          done={() => { setAdding(false); setEditing(null); }} />
      )}
      {state.gst.length === 0
        ? <EmptyState title="No GST ITC rows yet" body="For each month (or supplier), enter ITC you claimed and ITC actually showing in GSTR-2B. The gap is blocked credit — cash you already paid as tax but cannot use yet." actionLabel="Add ITC row" onAction={() => setAdding(true)} />
        : (
          <div className="space-y-2">
            {state.gst.map((g) => {
              const blocked = Math.max(g.claimed - g.in2b, 0);
              const monthLabel = parseDate(`${g.month}-01`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
              return (
                <Card key={g.id}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold">{monthLabel}{g.supplier && <span className="font-medium text-[var(--dim)]"> · {g.supplier}</span>}</p>
                      <p className="num text-sm text-[var(--dim)]">Claimed {inr(g.claimed)} · In 2B {inr(g.in2b)}</p>
                    </div>
                    <div className="text-right">
                      <p className={`num text-lg font-extrabold ${blocked > 0 ? "text-[var(--amber)]" : "text-[var(--accent)]"}`}>{inr(blocked)}</p>
                      <p className="text-xs text-[var(--dim)]">blocked</p>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {blocked > 0 ? <Flag tone="amber">Supplier follow-up needed</Flag> : <Flag tone="green"><CheckCircle2 size={13} />Fully matched</Flag>}
                    <Flag tone={g.followUp === "resolved" ? "green" : g.followUp === "not_started" && blocked > 0 ? "red" : "dim"}>{FOLLOW_LABEL[g.followUp]}</Flag>
                  </div>
                  {g.notes && <p className="mt-2 text-sm text-[var(--dim)]">{g.notes}</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {blocked > 0 && (
                      <button type="button" className={btnSmall} aria-label={`Copy supplier follow-up for ${monthLabel}`}
                        onClick={() => copyText(
                          `Hello${g.supplier ? ` ${g.supplier}` : ""} team,\n\nFor ${monthLabel}, input tax credit of ${inr(blocked)} from your invoices is not reflecting in our GSTR-2B (claimed ${inr(g.claimed)}, showing ${inr(g.in2b)}). Please check your GSTR-1 filing for our GSTIN and confirm the amendment/filing date so our credit is not blocked.\n\nThank you.`,
                          setNotice, "Supplier follow-up draft")}>
                        <ClipboardCopy size={15} />Copy supplier follow-up
                      </button>
                    )}
                    <button type="button" className={btnSmall} aria-label={`Edit GST ITC ${monthLabel}`} onClick={() => { setEditing(g); setAdding(false); window.scrollTo({ top: 0 }); }}><Pencil size={15} />Edit</button>
                    <ConfirmDelete label={`Delete GST ITC ${monthLabel}`} onConfirm={() => del.mutate(g.id)} />
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      <p className="text-xs text-[var(--dim)]">Blocked = claimed − in GSTR-2B (never below zero). Confirm eligibility and reversal rules with your CA; this tracker only organises your numbers.</p>
    </div>
  );
}

function GstForm({ initial, invalidate, onError, setNotice, done }: {
  initial: Gst | null; invalidate: () => void;
  onError: (e: unknown) => void; setNotice: (s: string) => void; done: () => void;
}) {
  const [month, setMonth] = useState(initial?.month ?? todayStr().slice(0, 7));
  const [supplier, setSupplier] = useState(initial?.supplier ?? "");
  const [claimed, setClaimed] = useState(initial ? String(initial.claimed) : "");
  const [in2b, setIn2b] = useState(initial ? String(initial.in2b) : "");
  const [followUp, setFollowUp] = useState<Gst["followUp"]>(initial?.followUp ?? "not_started");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState("");
  const blocked = Math.max((Number(claimed) || 0) - (Number(in2b) || 0), 0);
  const save = useMutation({
    mutationFn: async () => api.upsertGst({
      id: initial?.id, month, supplier, claimed: Number(claimed) || 0, in2b: Number(in2b) || 0, followUp, notes,
    }),
    onSuccess: () => { invalidate(); setNotice(initial ? "GST ITC row updated." : "GST ITC row added."); done(); },
    onError,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}$/.test(month)) { setError("Pick the month."); return; }
    setError(""); save.mutate();
  };
  return (
    <Card>
      <h2 className="mb-3 font-bold">{initial ? "Edit ITC row" : "Add ITC row"}</h2>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
        <Field label="Month"><input {...FIELDS.upsertGst.month} aria-label="ITC month" type="month" className={`${inputCls} num`} value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
        <Field label="Supplier (optional)"><input {...FIELDS.upsertGst.supplier} aria-label="ITC supplier" className={inputCls} value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Leave blank for month total" /></Field>
        <Field label="ITC claimed ₹"><input {...FIELDS.upsertGst.claimed} aria-label="ITC claimed in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={claimed} onChange={(e) => setClaimed(e.target.value)} /></Field>
        <Field label="ITC in GSTR-2B ₹"><input {...FIELDS.upsertGst.in2b} aria-label="ITC in GSTR-2B in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={in2b} onChange={(e) => setIn2b(e.target.value)} /></Field>
        <Field label="Supplier follow-up">
          <select {...FIELDS.upsertGst.followUp} aria-label="Supplier follow-up status" className={inputCls} value={followUp} onChange={(e) => setFollowUp(e.target.value as Gst["followUp"])}>
            <option value="not_started">Not started</option>
            <option value="asked_supplier">Asked supplier</option>
            <option value="supplier_promised">Supplier promised to file</option>
            <option value="resolved">Resolved</option>
          </select>
        </Field>
        <div className="self-end pb-1"><p className="text-xs font-semibold tracking-wide text-[var(--dim)] uppercase">Blocked credit</p><p className="num text-xl font-extrabold text-[var(--amber)]">{inr(blocked)}</p></div>
        <Field label="Notes"><input {...FIELDS.upsertGst.notes} aria-label="GST notes" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {error && <p role="alert" className="text-sm font-semibold text-[var(--red)] sm:col-span-2">{error}</p>}
        <div className="flex gap-2 sm:col-span-2">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>{initial ? "Save changes" : "Save ITC row"}</button>
          <button type="button" className={btnGhost} onClick={done}>Cancel</button>
        </div>
      </form>
    </Card>
  );
}

/* ---------- Actions queue ---------- */
interface ActionItem {
  key: string; impact: number; severity: "red" | "amber" | "green";
  title: string; detail: string; tab: Tab; draft?: string;
}
function actionItems(state: State, m: Metrics): ActionItem[] {
  const today = todayStr();
  const items: ActionItem[] = [];
  for (const r of m.openRec) {
    const outstanding = r.amount - r.received;
    const late = diffDays(today, r.dueDate);
    const promiseBroken = r.promiseDate !== null && r.promiseDate < today;
    if (late > 0 || promiseBroken) {
      items.push({
        key: `rec-${r.id}`, impact: outstanding, severity: late >= 30 || promiseBroken ? "red" : "amber",
        title: `Chase ${r.customer} — ${inr(outstanding)}`,
        detail: `${late > 0 ? `${late} days late` : "Due"}${r.invoiceNo ? ` · ${r.invoiceNo}` : ""}${promiseBroken ? ` · promise of ${fmtDate(r.promiseDate)} passed` : ""}. Copy the draft and send it yourself.`,
        tab: "receivables", draft: chaseDraft(state, r),
      });
    } else if (diffDays(r.promiseDate ?? r.dueDate, today) <= 3) {
      items.push({
        key: `rec-soon-${r.id}`, impact: outstanding, severity: "green",
        title: `Confirm ${r.customer} pays ${inr(outstanding)} on ${fmtDate(r.promiseDate ?? r.dueDate)}`,
        detail: "A one-line confirmation before the due date prevents a silent delay.",
        tab: "receivables", draft: chaseDraft(state, r),
      });
    }
  }
  for (const p of m.openPay) {
    const outstanding = p.amount - p.paid;
    const late = diffDays(today, p.dueDate);
    const msme = msmeFlag(p);
    if (late >= 0 || diffDays(p.dueDate, today) <= 7 || (msme !== null && msme.includes("check"))) {
      items.push({
        key: `pay-${p.id}`, impact: outstanding,
        severity: late > 0 || (msme?.includes("check") ?? false) ? "red" : p.priority === "high" ? "amber" : "green",
        title: `${late > 0 ? "Overdue payment" : "Payment due"}: ${p.supplier} — ${inr(outstanding)}`,
        detail: `Due ${fmtDate(p.dueDate)}${late > 0 ? ` (${late} days ago)` : ""} · ${p.priority} priority${msme ? ` · ${msme}` : ""}. Pay, part-pay, or negotiate a new date in writing.`,
        tab: "payables",
      });
    }
  }
  for (const g of state.gst) {
    const blocked = Math.max(g.claimed - g.in2b, 0);
    if (blocked > 0 && g.followUp !== "resolved") {
      items.push({
        key: `gst-${g.id}`, impact: blocked, severity: g.followUp === "not_started" ? "amber" : "green",
        title: `Unblock GST ITC ${inr(blocked)}${g.supplier ? ` — ${g.supplier}` : ""}`,
        detail: `${parseDate(`${g.month}-01`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })} · ${FOLLOW_LABEL[g.followUp].toLowerCase()}. Ask the supplier to check GSTR-1 filing.`,
        tab: "gst",
      });
    }
  }
  for (const i of state.inventory) {
    const days = diffDays(today, i.receivedDate);
    const value = i.quantity * i.unitValue;
    if (days >= state.settings.deadDays && value > 0) {
      items.push({
        key: `inv-${i.id}`, impact: value, severity: "amber",
        title: `Free dead stock: ${i.item} — ${inr(value)} locked`,
        detail: `${days} days in stock. Discount, bundle, return to supplier, or scrap — any recovery beats zero.`,
        tab: "inventory",
      });
    }
  }
  if (m.firstNegative) {
    items.push({
      key: "gap", impact: Math.abs(m.firstNegative.closing), severity: "red",
      title: `Close the cash gap before week of ${fmtDate(m.firstNegative.start)}`,
      detail: `Forecast closing ${inr(m.firstNegative.closing)}. Pull a collection forward, split a payable, or add a planned inflow in Forecast.`,
      tab: "forecast",
    });
  }
  return items.sort((a, b) => b.impact - a.impact);
}

function ActionsScreen({ state, m, go, setNotice }: { state: State; m: Metrics; go: (t: Tab) => void; setNotice: (s: string) => void }) {
  const items = actionItems(state, m);
  const totalImpact = sum(items.map((i) => i.impact));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Today's queue — ranked by cash impact</h1>
        <p className="text-sm text-[var(--dim)]">{items.length === 0 ? "Nothing urgent. Add receivables/payables and overdue items will queue here automatically." : `${items.length} actions · ${inr(totalImpact)} of cash in play. Biggest rupee first.`}</p>
      </div>
      {items.length === 0
        ? <EmptyState title="Queue is clear" body="No overdue collections, urgent payments, blocked ITC or dead stock right now. That is the goal — keep dates updated and this stays short." actionLabel="Check forecast" onAction={() => go("forecast")} />
        : (
          <ol className="space-y-2">
            {items.map((item, idx) => (
              <li key={item.key}>
                <Card className="flex gap-3">
                  <span className="num flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--ink)] font-extrabold text-[var(--on-ink)]">{idx + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="font-bold break-words">{item.title}</p>
                      <Flag tone={item.severity}>{item.severity === "red" ? "Urgent" : item.severity === "amber" ? "This week" : "Confirm"}</Flag>
                    </div>
                    <p className="mt-0.5 text-sm text-[var(--dim)]">{item.detail}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {item.draft && (
                        <button type="button" className={btnSmall} aria-label={`Copy draft: ${item.title}`}
                          onClick={() => copyText(item.draft ?? "", setNotice, "Draft")}>
                          <ClipboardCopy size={15} />Copy draft
                        </button>
                      )}
                      <button type="button" className={btnSmall} aria-label={`Open section for: ${item.title}`} onClick={() => go(item.tab)}>Open</button>
                    </div>
                  </div>
                </Card>
              </li>
            ))}
          </ol>
        )}
    </div>
  );
}

/* ---------- Reports / export ---------- */
function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const csvCell = (v: string | number | boolean | null) => `"${String(v ?? "").replace(/"/g, '""')}"`;
function buildCsv(state: State, m: Metrics): string {
  const lines: string[] = [];
  lines.push(["Working Capital Desk report", state.settings.businessName, todayStr()].map(csvCell).join(","));
  lines.push(["Cash today", state.settings.cashToday].map(csvCell).join(","));
  lines.push(["Receivables open", m.recTotal, "Overdue", m.recOverdue].map(csvCell).join(","));
  lines.push(["Payables open", m.payTotal, "Due 7d", m.payDue7, "Due 30d", m.payDue30].map(csvCell).join(","));
  lines.push(["Inventory lock", m.invTotal, "Slow", m.invSlow, "Dead", m.invDead].map(csvCell).join(","));
  lines.push(["GST ITC blocked", m.itcBlocked].map(csvCell).join(","));
  lines.push("");
  lines.push(["RECEIVABLES", "Customer", "Invoice", "Amount", "Received", "Outstanding", "Invoice date", "Due date", "Promise date", "Status"].map(csvCell).join(","));
  for (const r of state.receivables) lines.push(["", r.customer, r.invoiceNo, r.amount, r.received, r.amount - r.received, r.invoiceDate, r.dueDate, r.promiseDate, r.status].map(csvCell).join(","));
  lines.push("");
  lines.push(["PAYABLES", "Supplier", "Bill", "Amount", "Paid", "Outstanding", "Bill date", "Due date", "Priority", "MSME", "Status"].map(csvCell).join(","));
  for (const p of state.payables) lines.push(["", p.supplier, p.billNo, p.amount, p.paid, p.amount - p.paid, p.billDate, p.dueDate, p.priority, p.isMsme ? "yes" : "no", p.status].map(csvCell).join(","));
  lines.push("");
  lines.push(["INVENTORY", "Item", "SKU", "Quantity", "Unit cost", "Value", "Received date", "Days in stock"].map(csvCell).join(","));
  for (const i of state.inventory) lines.push(["", i.item, i.sku, i.quantity, i.unitValue, i.quantity * i.unitValue, i.receivedDate, diffDays(todayStr(), i.receivedDate)].map(csvCell).join(","));
  lines.push("");
  lines.push(["GST ITC", "Month", "Supplier", "Claimed", "In GSTR-2B", "Blocked", "Follow-up"].map(csvCell).join(","));
  for (const g of state.gst) lines.push(["", g.month, g.supplier, g.claimed, g.in2b, Math.max(g.claimed - g.in2b, 0), g.followUp].map(csvCell).join(","));
  lines.push("");
  lines.push(["13-WEEK FORECAST", "Week start", "Week end", "Opening", "Cash in", "Cash out", "Closing"].map(csvCell).join(","));
  for (const w of m.weeks) lines.push([`Week ${w.idx + 1}`, w.start, w.end, w.opening, w.totalIn, w.totalOut, w.closing].map(csvCell).join(","));
  return lines.join("\n");
}

function Reports({ state, m, setNotice }: { state: State; m: Metrics; setNotice: (s: string) => void }) {
  const [busy, setBusy] = useState(false);
  const empty = state.receivables.length + state.payables.length + state.inventory.length + state.gst.length === 0;

  const pdf = async () => {
    setBusy(true);
    try {
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF({ unit: "mm", format: "a4" });
      let y = 16;
      const line = (text: string, size = 10, bold = false) => {
        if (y > 282) { doc.addPage(); y = 16; }
        doc.setFontSize(size); doc.setFont("helvetica", bold ? "bold" : "normal");
        for (const part of doc.splitTextToSize(text, 180) as string[]) { doc.text(part, 15, y); y += size * 0.52; }
      };
      const rs = (n: number) => `Rs ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
      line("Working Capital Desk — Evidence Report", 16, true);
      line(`${state.settings.businessName || "Business"} · Generated ${fmtDate(todayStr())} · User-entered figures, deterministic date math`, 9);
      y += 3;
      line("Summary", 13, true);
      line(`Cash today: ${rs(state.settings.cashToday)} · Runway: ${m.runwayDays === null ? "n/a" : `${m.runwayDays} days`}`);
      line(`Receivables open: ${rs(m.recTotal)} (overdue ${rs(m.recOverdue)})`);
      line(`Payables open: ${rs(m.payTotal)} (due 7d ${rs(m.payDue7)}, due 30d ${rs(m.payDue30)})`);
      line(`Inventory lock: ${rs(m.invTotal)} (slow ${rs(m.invSlow)}, dead ${rs(m.invDead)})`);
      line(`GST ITC blocked: ${rs(m.itcBlocked)} · 30-day cash gap: ${rs(m.gap30)}`);
      line(m.firstNegative ? `First negative forecast week: ${fmtDate(m.firstNegative.start)} closing ${rs(m.firstNegative.closing)}` : "No negative closing week in 13-week forecast.");
      y += 3;
      line("Receivables", 13, true);
      if (state.receivables.length === 0) line("None recorded.");
      for (const r of state.receivables) line(`${r.customer} ${r.invoiceNo} — outstanding ${rs(r.amount - r.received)} of ${rs(r.amount)}, due ${fmtDate(r.dueDate)}${r.promiseDate ? `, promised ${fmtDate(r.promiseDate)}` : ""}, ${r.status}`);
      y += 3;
      line("Payables", 13, true);
      if (state.payables.length === 0) line("None recorded.");
      for (const p of state.payables) line(`${p.supplier} ${p.billNo} — outstanding ${rs(p.amount - p.paid)} of ${rs(p.amount)}, due ${fmtDate(p.dueDate)}, ${p.priority}${p.isMsme ? ", MSME supplier" : ""}, ${p.status}`);
      y += 3;
      line("Inventory lock", 13, true);
      if (state.inventory.length === 0) line("None recorded.");
      for (const i of state.inventory) line(`${i.item} ${i.sku} — ${i.quantity} x ${rs(i.unitValue)} = ${rs(i.quantity * i.unitValue)}, received ${fmtDate(i.receivedDate)} (${diffDays(todayStr(), i.receivedDate)} days)`);
      y += 3;
      line("GST ITC", 13, true);
      if (state.gst.length === 0) line("None recorded.");
      for (const g of state.gst) line(`${g.month} ${g.supplier} — claimed ${rs(g.claimed)}, in GSTR-2B ${rs(g.in2b)}, blocked ${rs(Math.max(g.claimed - g.in2b, 0))}, ${FOLLOW_LABEL[g.followUp]}`);
      y += 3;
      line("13-week forecast (opening / in / out / closing)", 13, true);
      for (const w of m.weeks) line(`Week ${w.idx + 1} ${fmtDate(w.start)}: ${rs(w.opening)} / +${rs(w.totalIn)} / -${rs(w.totalOut)} / ${rs(w.closing)}`);
      y += 3;
      line("Assumptions: collections on promise/due dates, overdue in week 1, weekly other in/out as set by user. Planning math only — not financial, tax or legal advice.", 8);
      doc.save(`working-capital-report-${todayStr()}.pdf`);
      setNotice("PDF report downloaded.");
    } catch {
      setNotice("PDF could not be generated here. Use the CSV download instead.");
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Evidence report</h1>
        <p className="text-sm text-[var(--dim)]">One dated snapshot of stuck money, dues, stock lock, blocked ITC and the 13-week forecast — for your CA, bank discussion or partner review. Generated on your device from your entries.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Cash today" value={compact(state.settings.cashToday)} sub={m.runwayDays === null ? "Runway n/a" : `Runway ${m.runwayDays} days`} />
        <Stat label="Overdue receivables" value={compact(m.recOverdue)} sub={`Open ${compact(m.recTotal)}`} tone={m.recOverdue > 0 ? "red" : undefined} />
        <Stat label="Payables due 30d" value={compact(m.payDue30)} sub={`30-day gap ${compact(m.gap30)}`} tone={m.gap30 > 0 ? "amber" : undefined} />
        <Stat label="Stock + ITC stuck" value={compact(m.invSlow + m.invDead + m.itcBlocked)} sub={`Dead ${compact(m.invDead)} · ITC ${compact(m.itcBlocked)}`} />
      </div>
      {empty && <EmptyState title="Report will be mostly empty" body="Add receivables, payables, inventory or GST ITC first — the report simply prints what you have entered, with dates." />}
      <Card>
        <h2 className="flex items-center gap-2 font-bold"><Receipt size={18} />Download</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={busy} onClick={pdf}><FileText size={17} />{busy ? "Making PDF…" : "Download PDF report"}</button>
          <button type="button" className={btnGhost} onClick={() => { download(`working-capital-${todayStr()}.csv`, buildCsv(state, m), "text/csv"); setNotice("CSV downloaded."); }}>
            <Download size={17} />Download CSV
          </button>
          <button type="button" className={btnGhost} onClick={() => { download(`working-capital-backup-${todayStr()}.json`, JSON.stringify(state, null, 2), "application/json"); setNotice("Backup JSON downloaded. Import it anytime in Settings."); }}>
            <Download size={17} />Backup JSON
          </button>
        </div>
        <p className="mt-3 text-xs text-[var(--dim)]">The PDF states its assumptions on the last line. Keep the CSV/JSON as your own backup — this desk has no login and no bank access, by design.</p>
      </Card>
    </div>
  );
}

/* ---------- Settings ---------- */
function SettingsScreen({ state, invalidate, onError, setNotice, go }: {
  state: State; invalidate: () => void; onError: (e: unknown) => void;
  setNotice: (s: string) => void; go: (t: Tab) => void;
}) {
  const s = state.settings;
  const [businessName, setBusinessName] = useState(s.businessName);
  const [cashToday, setCashToday] = useState(String(s.cashToday || ""));
  const [weeklyOtherIn, setWeeklyOtherIn] = useState(String(s.weeklyOtherIn || ""));
  const [weeklyOtherOut, setWeeklyOtherOut] = useState(String(s.weeklyOtherOut || ""));
  const [slowDays, setSlowDays] = useState(String(s.slowDays));
  const [deadDays, setDeadDays] = useState(String(s.deadDays));
  const [error, setError] = useState("");
  const [confirmWipe, setConfirmWipe] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = useMutation({
    mutationFn: async () => api.saveSettings({
      businessName, cashToday: Number(cashToday) || 0,
      weeklyOtherIn: Number(weeklyOtherIn) || 0, weeklyOtherOut: Number(weeklyOtherOut) || 0,
      slowDays: Number(slowDays), deadDays: Number(deadDays),
    }),
    onSuccess: () => { invalidate(); setNotice("Settings saved. Dashboard and forecast recalculated."); },
    onError,
  });
  const wipe = useMutation({
    mutationFn: async () => api.deleteAll({}),
    onSuccess: () => { invalidate(); setConfirmWipe(false); setNotice("All data deleted. The desk is empty again."); go("dashboard"); },
    onError,
  });
  const importMut = useMutation({
    mutationFn: async (payload: Parameters<typeof api.importAll>[0]) => api.importAll(payload),
    onSuccess: () => { invalidate(); setNotice("Backup imported. All screens now show the imported data."); go("dashboard"); },
    onError,
  });

  const onImportFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as State;
      if (!parsed.settings || !Array.isArray(parsed.receivables) || !Array.isArray(parsed.payables)) {
        setNotice("That file is not a Working Capital Desk backup.");
        return;
      }
      importMut.mutate({
        settings: parsed.settings,
        receivables: parsed.receivables.map(({ id: _id, ...rest }) => rest),
        payables: parsed.payables.map(({ id: _id, ...rest }) => rest),
        inventory: (parsed.inventory ?? []).map(({ id: _id, ...rest }) => rest),
        gst: (parsed.gst ?? []).map(({ id: _id, ...rest }) => rest),
        forecastWeeks: parsed.forecastWeeks ?? [],
      });
    } catch {
      setNotice("Could not read that file. Choose the backup JSON downloaded from Reports.");
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!(Number(slowDays) >= 1) || !(Number(deadDays) > Number(slowDays))) {
      setError("Dead-stock days must be more than slow-stock days.");
      return;
    }
    setError(""); save.mutate();
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Settings</h1>
        <p className="text-sm text-[var(--dim)]">Free forever. No login, no bank connection, no auto-send, no paywall. Your entries stay in this desk until you export or delete them.</p>
      </div>
      <Card>
        <h2 className="mb-3 flex items-center gap-2 font-bold"><Banknote size={18} />Business & weekly cash</h2>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
          <Field label="Business name"><input {...FIELDS.saveSettings.businessName} aria-label="Business name" className={inputCls} value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Sharma Auto Components" /></Field>
          <Field label="Cash today ₹ (bank + hand)"><input {...FIELDS.saveSettings.cashToday} aria-label="Cash today in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={cashToday} onChange={(e) => setCashToday(e.target.value)} /></Field>
          <Field label="Other cash in every week ₹"><input {...FIELDS.saveSettings.weeklyOtherIn} aria-label="Other cash in every week in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={weeklyOtherIn} onChange={(e) => setWeeklyOtherIn(e.target.value)} placeholder="e.g. regular counter sales" /></Field>
          <Field label="Other cash out every week ₹"><input {...FIELDS.saveSettings.weeklyOtherOut} aria-label="Other cash out every week in rupees" type="number" inputMode="decimal" step="any" className={`${inputCls} num`} value={weeklyOtherOut} onChange={(e) => setWeeklyOtherOut(e.target.value)} placeholder="e.g. wages, fuel, rent share" /></Field>
          <Field label="Slow stock after (days)"><input {...FIELDS.saveSettings.slowDays} aria-label="Slow stock days" type="number" inputMode="numeric" className={`${inputCls} num`} value={slowDays} onChange={(e) => setSlowDays(e.target.value)} /></Field>
          <Field label="Dead stock after (days)"><input {...FIELDS.saveSettings.deadDays} aria-label="Dead stock days" type="number" inputMode="numeric" className={`${inputCls} num`} value={deadDays} onChange={(e) => setDeadDays(e.target.value)} /></Field>
          {error && <p role="alert" className="text-sm font-semibold text-[var(--red)] sm:col-span-2">{error}</p>}
          <div className="sm:col-span-2"><button type="submit" className={btnPrimary} disabled={save.isPending}>Save settings</button></div>
        </form>
      </Card>

      <Card>
        <h2 className="mb-1 font-bold">Export / import</h2>
        <p className="text-sm text-[var(--dim)]">Backup JSON contains everything. Importing replaces current data with the backup — export first if unsure.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnGhost} onClick={() => { download(`working-capital-backup-${todayStr()}.json`, JSON.stringify(state, null, 2), "application/json"); setNotice("Backup JSON downloaded."); }}>
            <Download size={17} />Export backup
          </button>
          <button type="button" className={btnGhost} onClick={() => fileRef.current?.click()} disabled={importMut.isPending}>
            <Upload size={17} />{importMut.isPending ? "Importing…" : "Import backup"}
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import backup file"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImportFile(f); e.target.value = ""; }} />
        </div>
      </Card>

      <Card className="border-[var(--red)]">
        <h2 className="mb-1 font-bold text-[var(--red)]">Delete everything</h2>
        <p className="text-sm text-[var(--dim)]">Removes settings, receivables, payables, inventory, GST ITC and forecast adjustments. Export a backup first if you may need it.</p>
        {!confirmWipe
          ? <button type="button" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--red)] px-4 py-2 font-bold text-[var(--red)]" onClick={() => setConfirmWipe(true)}><Trash2 size={17} />Delete all data</button>
          : (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--red)] px-4 py-2 font-bold text-white" disabled={wipe.isPending} onClick={() => wipe.mutate()}>
                {wipe.isPending ? "Deleting…" : "Yes, delete everything"}
              </button>
              <button type="button" className={btnGhost} onClick={() => setConfirmWipe(false)}>Keep my data</button>
            </div>
          )}
      </Card>
    </div>
  );
}
