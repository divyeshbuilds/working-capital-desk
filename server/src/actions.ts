import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, eq } from "drizzle-orm";
import * as schema from "./schema";

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const monthStr = z.string().regex(/^\d{4}-\d{2}$/, "Use YYYY-MM");
const money = z.number().min(0).max(1_000_000_000_000);
const name = z.string().trim().min(1).max(160);
const short = z.string().trim().max(160).default("");
const notes = z.string().trim().max(1000).default("");
const idOpt = z.number().int().positive().optional();
const ok = z.object({ ok: z.literal(true), id: z.number() });
const okOnly = z.object({ ok: z.literal(true) });

const paise = (rupees: number) => Math.round(rupees * 100);
const rupees = (p: number) => p / 100;

const settingsShape = z.object({
  businessName: z.string(),
  cashToday: z.number(),
  weeklyOtherIn: z.number(),
  weeklyOtherOut: z.number(),
  slowDays: z.number(),
  deadDays: z.number(),
});
const receivableShape = z.object({
  id: z.number(), customer: z.string(), invoiceNo: z.string(),
  amount: z.number(), received: z.number(), invoiceDate: z.string(),
  dueDate: z.string(), promiseDate: z.string().nullable(),
  status: z.enum(["open", "paid"]), notes: z.string(),
});
const payableShape = z.object({
  id: z.number(), supplier: z.string(), billNo: z.string(),
  amount: z.number(), paid: z.number(), billDate: z.string(),
  dueDate: z.string(), priority: z.enum(["high", "normal", "low"]),
  isMsme: z.boolean(), status: z.enum(["open", "paid"]), notes: z.string(),
});
const inventoryShape = z.object({
  id: z.number(), item: z.string(), sku: z.string(), quantity: z.number(),
  unitValue: z.number(), receivedDate: z.string(), notes: z.string(),
});
const gstShape = z.object({
  id: z.number(), month: z.string(), supplier: z.string(),
  claimed: z.number(), in2b: z.number(),
  followUp: z.enum(["not_started", "asked_supplier", "supplier_promised", "resolved"]),
  notes: z.string(),
});
const forecastWeekShape = z.object({
  weekStart: z.string(), otherIn: z.number(), otherOut: z.number(), note: z.string(),
});

const stateResponse = z.object({
  settings: settingsShape,
  receivables: z.array(receivableShape),
  payables: z.array(payableShape),
  inventory: z.array(inventoryShape),
  gst: z.array(gstShape),
  forecastWeeks: z.array(forecastWeekShape),
});

async function loadState(ctx: Ctx): Promise<z.infer<typeof stateResponse>> {
  const db = ctx.db<typeof schema>();
  const [s] = await db.select().from(schema.settings).where(eq(schema.settings.id, 1));
  const rec = await db.select().from(schema.receivables).orderBy(asc(schema.receivables.dueDate), asc(schema.receivables.id));
  const pay = await db.select().from(schema.payables).orderBy(asc(schema.payables.dueDate), asc(schema.payables.id));
  const inv = await db.select().from(schema.inventoryItems).orderBy(asc(schema.inventoryItems.receivedDate), asc(schema.inventoryItems.id));
  const gst = await db.select().from(schema.gstItc).orderBy(asc(schema.gstItc.month), asc(schema.gstItc.id));
  const fw = await db.select().from(schema.forecastWeeks).orderBy(asc(schema.forecastWeeks.weekStart));
  return {
    settings: {
      businessName: s?.businessName ?? "",
      cashToday: rupees(s?.cashTodayPaise ?? 0),
      weeklyOtherIn: rupees(s?.weeklyOtherInPaise ?? 0),
      weeklyOtherOut: rupees(s?.weeklyOtherOutPaise ?? 0),
      slowDays: s?.slowDays ?? 60,
      deadDays: s?.deadDays ?? 120,
    },
    receivables: rec.map((r) => ({
      id: r.id, customer: r.customer, invoiceNo: r.invoiceNo,
      amount: rupees(r.amountPaise), received: rupees(r.receivedPaise),
      invoiceDate: r.invoiceDate, dueDate: r.dueDate, promiseDate: r.promiseDate,
      status: r.status, notes: r.notes,
    })),
    payables: pay.map((r) => ({
      id: r.id, supplier: r.supplier, billNo: r.billNo,
      amount: rupees(r.amountPaise), paid: rupees(r.paidPaise),
      billDate: r.billDate, dueDate: r.dueDate, priority: r.priority,
      isMsme: r.isMsme === 1, status: r.status, notes: r.notes,
    })),
    inventory: inv.map((r) => ({
      id: r.id, item: r.item, sku: r.sku, quantity: r.quantity,
      unitValue: rupees(r.unitValuePaise), receivedDate: r.receivedDate, notes: r.notes,
    })),
    gst: gst.map((r) => ({
      id: r.id, month: r.month, supplier: r.supplier,
      claimed: rupees(r.claimedPaise), in2b: rupees(r.in2bPaise),
      followUp: r.followUp, notes: r.notes,
    })),
    forecastWeeks: fw.map((r) => ({
      weekStart: r.weekStart, otherIn: rupees(r.otherInPaise),
      otherOut: rupees(r.otherOutPaise), note: r.note,
    })),
  };
}

export const Actions = {
  getState: defineAction({
    description: "Returns all Working Capital Desk data: settings, receivables, payables, inventory, GST ITC rows and forecast week adjustments.",
    request: z.object({}),
    response: stateResponse,
    handler: async (ctx) => loadState(ctx),
  }),

  saveSettings: defineAction({
    description: "Saves business name, cash today, recurring weekly other in/out and slow/dead inventory day thresholds.",
    request: z.object({
      businessName: z.string().trim().max(160),
      cashToday: z.number().min(-1_000_000_000_000).max(1_000_000_000_000),
      weeklyOtherIn: money,
      weeklyOtherOut: money,
      slowDays: z.number().int().min(1).max(3650),
      deadDays: z.number().int().min(1).max(3650),
    }),
    response: okOnly,
    async handler(ctx, args): Promise<z.infer<typeof okOnly>> {
      if (args.deadDays <= args.slowDays) throw new Error("Dead-stock days must be more than slow-stock days.");
      const db = ctx.db<typeof schema>();
      const values = {
        id: 1, businessName: args.businessName, cashTodayPaise: paise(args.cashToday),
        weeklyOtherInPaise: paise(args.weeklyOtherIn), weeklyOtherOutPaise: paise(args.weeklyOtherOut),
        slowDays: args.slowDays, deadDays: args.deadDays, updatedAt: Date.now(),
      };
      await db.insert(schema.settings).values(values)
        .onConflictDoUpdate({ target: schema.settings.id, set: values });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  upsertReceivable: defineAction({
    description: "Adds or updates a receivable: customer, invoice, amount, received amount, invoice/due/promise dates and status.",
    request: z.object({
      id: idOpt, customer: name, invoiceNo: short, amount: money, received: money,
      invoiceDate: dateStr, dueDate: dateStr,
      promiseDate: dateStr.nullable().default(null),
      status: z.enum(["open", "paid"]).default("open"), notes,
    }),
    response: ok,
    async handler(ctx, args): Promise<z.infer<typeof ok>> {
      if (args.amount <= 0) throw new Error("Amount must be more than zero.");
      if (args.received > args.amount) throw new Error("Received amount cannot be more than the invoice amount.");
      const db = ctx.db<typeof schema>();
      const status = args.received >= args.amount ? "paid" as const : args.status;
      const values = {
        customer: args.customer, invoiceNo: args.invoiceNo,
        amountPaise: paise(args.amount), receivedPaise: paise(args.received),
        invoiceDate: args.invoiceDate, dueDate: args.dueDate, promiseDate: args.promiseDate,
        status, notes: args.notes,
      };
      if (args.id) {
        await db.update(schema.receivables).set(values).where(eq(schema.receivables.id, args.id));
        ctx.invalidateQueries();
        return { ok: true, id: args.id };
      }
      const [row] = await db.insert(schema.receivables).values({ ...values, createdAt: Date.now() }).returning();
      if (!row) throw new Error("Could not save receivable.");
      ctx.invalidateQueries();
      return { ok: true, id: row.id };
    },
  }),

  deleteReceivable: defineAction({
    description: "Deletes one receivable by id.",
    request: z.object({ id: z.number().int().positive() }),
    response: okOnly,
    async handler(ctx, args): Promise<z.infer<typeof okOnly>> {
      await ctx.db<typeof schema>().delete(schema.receivables).where(eq(schema.receivables.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  upsertPayable: defineAction({
    description: "Adds or updates a payable: supplier, bill, amount, paid amount, bill/due dates, priority, MSME flag and status.",
    request: z.object({
      id: idOpt, supplier: name, billNo: short, amount: money, paid: money,
      billDate: dateStr, dueDate: dateStr,
      priority: z.enum(["high", "normal", "low"]).default("normal"),
      isMsme: z.boolean().default(false),
      status: z.enum(["open", "paid"]).default("open"), notes,
    }),
    response: ok,
    async handler(ctx, args): Promise<z.infer<typeof ok>> {
      if (args.amount <= 0) throw new Error("Amount must be more than zero.");
      if (args.paid > args.amount) throw new Error("Paid amount cannot be more than the bill amount.");
      const db = ctx.db<typeof schema>();
      const status = args.paid >= args.amount ? "paid" as const : args.status;
      const values = {
        supplier: args.supplier, billNo: args.billNo,
        amountPaise: paise(args.amount), paidPaise: paise(args.paid),
        billDate: args.billDate, dueDate: args.dueDate, priority: args.priority,
        isMsme: args.isMsme ? 1 : 0, status, notes: args.notes,
      };
      if (args.id) {
        await db.update(schema.payables).set(values).where(eq(schema.payables.id, args.id));
        ctx.invalidateQueries();
        return { ok: true, id: args.id };
      }
      const [row] = await db.insert(schema.payables).values({ ...values, createdAt: Date.now() }).returning();
      if (!row) throw new Error("Could not save payable.");
      ctx.invalidateQueries();
      return { ok: true, id: row.id };
    },
  }),

  deletePayable: defineAction({
    description: "Deletes one payable by id.",
    request: z.object({ id: z.number().int().positive() }),
    response: okOnly,
    async handler(ctx, args): Promise<z.infer<typeof okOnly>> {
      await ctx.db<typeof schema>().delete(schema.payables).where(eq(schema.payables.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  upsertInventory: defineAction({
    description: "Adds or updates an inventory item with quantity, unit value and received date for stock-lock tracking.",
    request: z.object({
      id: idOpt, item: name, sku: short,
      quantity: z.number().min(0).max(1_000_000_000),
      unitValue: money, receivedDate: dateStr, notes,
    }),
    response: ok,
    async handler(ctx, args): Promise<z.infer<typeof ok>> {
      const db = ctx.db<typeof schema>();
      const values = {
        item: args.item, sku: args.sku, quantity: args.quantity,
        unitValuePaise: paise(args.unitValue), receivedDate: args.receivedDate, notes: args.notes,
      };
      if (args.id) {
        await db.update(schema.inventoryItems).set(values).where(eq(schema.inventoryItems.id, args.id));
        ctx.invalidateQueries();
        return { ok: true, id: args.id };
      }
      const [row] = await db.insert(schema.inventoryItems).values({ ...values, createdAt: Date.now() }).returning();
      if (!row) throw new Error("Could not save inventory item.");
      ctx.invalidateQueries();
      return { ok: true, id: row.id };
    },
  }),

  deleteInventory: defineAction({
    description: "Deletes one inventory item by id.",
    request: z.object({ id: z.number().int().positive() }),
    response: okOnly,
    async handler(ctx, args): Promise<z.infer<typeof okOnly>> {
      await ctx.db<typeof schema>().delete(schema.inventoryItems).where(eq(schema.inventoryItems.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  upsertGst: defineAction({
    description: "Adds or updates a GST ITC row: month, supplier, ITC claimed, ITC in GSTR-2B and follow-up status.",
    request: z.object({
      id: idOpt, month: monthStr, supplier: short,
      claimed: money, in2b: money,
      followUp: z.enum(["not_started", "asked_supplier", "supplier_promised", "resolved"]).default("not_started"),
      notes,
    }),
    response: ok,
    async handler(ctx, args): Promise<z.infer<typeof ok>> {
      const db = ctx.db<typeof schema>();
      const values = {
        month: args.month, supplier: args.supplier,
        claimedPaise: paise(args.claimed), in2bPaise: paise(args.in2b),
        followUp: args.followUp, notes: args.notes,
      };
      if (args.id) {
        await db.update(schema.gstItc).set(values).where(eq(schema.gstItc.id, args.id));
        ctx.invalidateQueries();
        return { ok: true, id: args.id };
      }
      const [row] = await db.insert(schema.gstItc).values({ ...values, createdAt: Date.now() }).returning();
      if (!row) throw new Error("Could not save GST ITC row.");
      ctx.invalidateQueries();
      return { ok: true, id: row.id };
    },
  }),

  deleteGst: defineAction({
    description: "Deletes one GST ITC row by id.",
    request: z.object({ id: z.number().int().positive() }),
    response: okOnly,
    async handler(ctx, args): Promise<z.infer<typeof okOnly>> {
      await ctx.db<typeof schema>().delete(schema.gstItc).where(eq(schema.gstItc.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  upsertForecastWeek: defineAction({
    description: "Saves extra other cash in/out and a note for one forecast week (keyed by week start date).",
    request: z.object({
      weekStart: dateStr, otherIn: money, otherOut: money,
      note: z.string().trim().max(300).default(""),
    }),
    response: okOnly,
    async handler(ctx, args): Promise<z.infer<typeof okOnly>> {
      const db = ctx.db<typeof schema>();
      const values = {
        weekStart: args.weekStart, otherInPaise: paise(args.otherIn),
        otherOutPaise: paise(args.otherOut), note: args.note,
      };
      await db.insert(schema.forecastWeeks).values(values)
        .onConflictDoUpdate({ target: schema.forecastWeeks.weekStart, set: values });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  importAll: defineAction({
    description: "Replaces all desk data with an imported backup (settings, receivables, payables, inventory, GST ITC, forecast weeks).",
    request: z.object({
      settings: settingsShape,
      receivables: z.array(receivableShape.omit({ id: true })).max(5000),
      payables: z.array(payableShape.omit({ id: true })).max(5000),
      inventory: z.array(inventoryShape.omit({ id: true })).max(5000),
      gst: z.array(gstShape.omit({ id: true })).max(5000),
      forecastWeeks: z.array(forecastWeekShape).max(500),
    }),
    response: okOnly,
    async handler(ctx, args): Promise<z.infer<typeof okOnly>> {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      const stmts = [
        db.delete(schema.receivables),
        db.delete(schema.payables),
        db.delete(schema.inventoryItems),
        db.delete(schema.gstItc),
        db.delete(schema.forecastWeeks),
        db.delete(schema.settings),
      ];
      const [first, ...rest] = stmts;
      if (first) await db.batch([first, ...rest]);
      await db.insert(schema.settings).values({
        id: 1, businessName: args.settings.businessName.slice(0, 160),
        cashTodayPaise: paise(args.settings.cashToday),
        weeklyOtherInPaise: paise(args.settings.weeklyOtherIn),
        weeklyOtherOutPaise: paise(args.settings.weeklyOtherOut),
        slowDays: args.settings.slowDays, deadDays: args.settings.deadDays, updatedAt: now,
      });
      for (const r of args.receivables) {
        await db.insert(schema.receivables).values({
          customer: r.customer, invoiceNo: r.invoiceNo, amountPaise: paise(r.amount),
          receivedPaise: paise(r.received), invoiceDate: r.invoiceDate, dueDate: r.dueDate,
          promiseDate: r.promiseDate, status: r.status, notes: r.notes, createdAt: now,
        });
      }
      for (const r of args.payables) {
        await db.insert(schema.payables).values({
          supplier: r.supplier, billNo: r.billNo, amountPaise: paise(r.amount),
          paidPaise: paise(r.paid), billDate: r.billDate, dueDate: r.dueDate,
          priority: r.priority, isMsme: r.isMsme ? 1 : 0, status: r.status,
          notes: r.notes, createdAt: now,
        });
      }
      for (const r of args.inventory) {
        await db.insert(schema.inventoryItems).values({
          item: r.item, sku: r.sku, quantity: r.quantity,
          unitValuePaise: paise(r.unitValue), receivedDate: r.receivedDate,
          notes: r.notes, createdAt: now,
        });
      }
      for (const r of args.gst) {
        await db.insert(schema.gstItc).values({
          month: r.month, supplier: r.supplier, claimedPaise: paise(r.claimed),
          in2bPaise: paise(r.in2b), followUp: r.followUp, notes: r.notes, createdAt: now,
        });
      }
      for (const r of args.forecastWeeks) {
        await db.insert(schema.forecastWeeks).values({
          weekStart: r.weekStart, otherInPaise: paise(r.otherIn),
          otherOutPaise: paise(r.otherOut), note: r.note,
        }).onConflictDoNothing();
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteAll: defineAction({
    description: "Deletes every record in the desk and resets settings to empty.",
    request: z.object({}),
    response: okOnly,
    async handler(ctx): Promise<z.infer<typeof okOnly>> {
      const db = ctx.db<typeof schema>();
      const stmts = [
        db.delete(schema.receivables),
        db.delete(schema.payables),
        db.delete(schema.inventoryItems),
        db.delete(schema.gstItc),
        db.delete(schema.forecastWeeks),
        db.delete(schema.settings),
      ];
      const [first, ...rest] = stmts;
      if (first) await db.batch([first, ...rest]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
