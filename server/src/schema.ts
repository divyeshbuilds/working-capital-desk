import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  businessName: text("business_name").notNull().default(""),
  cashTodayPaise: integer("cash_today_paise").notNull().default(0),
  weeklyOtherInPaise: integer("weekly_other_in_paise").notNull().default(0),
  weeklyOtherOutPaise: integer("weekly_other_out_paise").notNull().default(0),
  slowDays: integer("slow_days").notNull().default(60),
  deadDays: integer("dead_days").notNull().default(120),
  updatedAt: integer("updated_at").notNull().default(0),
});

export const receivables = sqliteTable("receivables", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  customer: text("customer").notNull(),
  invoiceNo: text("invoice_no").notNull().default(""),
  amountPaise: integer("amount_paise").notNull(),
  receivedPaise: integer("received_paise").notNull().default(0),
  invoiceDate: text("invoice_date").notNull(),
  dueDate: text("due_date").notNull(),
  promiseDate: text("promise_date"),
  status: text("status", { enum: ["open", "paid"] }).notNull().default("open"),
  notes: text("notes").notNull().default(""),
  createdAt: integer("created_at").notNull().default(0),
});

export const payables = sqliteTable("payables", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  supplier: text("supplier").notNull(),
  billNo: text("bill_no").notNull().default(""),
  amountPaise: integer("amount_paise").notNull(),
  paidPaise: integer("paid_paise").notNull().default(0),
  billDate: text("bill_date").notNull(),
  dueDate: text("due_date").notNull(),
  priority: text("priority", { enum: ["high", "normal", "low"] }).notNull().default("normal"),
  isMsme: integer("is_msme").notNull().default(0),
  status: text("status", { enum: ["open", "paid"] }).notNull().default("open"),
  notes: text("notes").notNull().default(""),
  createdAt: integer("created_at").notNull().default(0),
});

export const inventoryItems = sqliteTable("inventory_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  item: text("item").notNull(),
  sku: text("sku").notNull().default(""),
  quantity: real("quantity").notNull().default(1),
  unitValuePaise: integer("unit_value_paise").notNull().default(0),
  receivedDate: text("received_date").notNull(),
  notes: text("notes").notNull().default(""),
  createdAt: integer("created_at").notNull().default(0),
});

export const gstItc = sqliteTable("gst_itc", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  month: text("month").notNull(),
  supplier: text("supplier").notNull().default(""),
  claimedPaise: integer("claimed_paise").notNull().default(0),
  in2bPaise: integer("in_2b_paise").notNull().default(0),
  followUp: text("follow_up", {
    enum: ["not_started", "asked_supplier", "supplier_promised", "resolved"],
  })
    .notNull()
    .default("not_started"),
  notes: text("notes").notNull().default(""),
  createdAt: integer("created_at").notNull().default(0),
});

export const forecastWeeks = sqliteTable("forecast_weeks", {
  weekStart: text("week_start").primaryKey(),
  otherInPaise: integer("other_in_paise").notNull().default(0),
  otherOutPaise: integer("other_out_paise").notNull().default(0),
  note: text("note").notNull().default(""),
});
