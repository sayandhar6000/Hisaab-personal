import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  CalculationResult,
  CurrencyCode,
  ExpenseState,
  LedgerResponse,
  LongTermDebt,
  Participant,
  PaymentHistoryEntry,
  SettlementPlan,
  StoredUser,
} from '../src/shared/types.ts';
import { fromMinorUnits, toMinorUnits } from './money.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_DB_PATH = path.resolve(__dirname, '../data/hisaab.db');

let dbInstance: DatabaseSync | null = null;
let activeDbPath: string | null = null;

function resolveDbPath(): string {
  return process.env.HISAAB_DB_PATH?.trim() || DEFAULT_DB_PATH;
}

export function getDb(): DatabaseSync {
  const targetPath = resolveDbPath();
  if (dbInstance && activeDbPath === targetPath) {
    return dbInstance;
  }

  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL UNIQUE,
      color_index INTEGER NOT NULL DEFAULT 0,
      is_me INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      state_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_history (
      id TEXT PRIMARY KEY,
      expense_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      bill_total REAL NOT NULL,
      kind TEXT NOT NULL DEFAULT 'expense',
      payments_json TEXT NOT NULL,
      transfers_json TEXT NOT NULL,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ledger_entries (
      id TEXT PRIMARY KEY,
      history_id TEXT NOT NULL,
      expense_id TEXT NOT NULL,
      from_user_id TEXT NOT NULL,
      from_name TEXT NOT NULL,
      to_user_id TEXT NOT NULL,
      to_name TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      amount_minor INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (history_id) REFERENCES payment_history(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_ledger_currency ON ledger_entries(currency);
    CREATE INDEX IF NOT EXISTS idx_ledger_expense ON ledger_entries(expense_id);
  `);

  dbInstance = db;
  activeDbPath = targetPath;
  return db;
}

export function resetDbForTests(dbPath = ':memory:'): void {
  process.env.HISAAB_DB_PATH = dbPath;
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    activeDbPath = null;
  }
  getDb();
}

function normalizeUserName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function makeUserId(normalized: string): string {
  const slug = normalized.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return `usr_${slug || 'user'}`;
}

export function upsertUser(input: {
  name: string;
  color_index?: number;
  is_me?: boolean;
}): StoredUser {
  const db = getDb();
  const cleanName = input.name.trim().replace(/\s+/g, ' ');
  const normalized = normalizeUserName(cleanName);
  const now = new Date().toISOString();

  const existing = db
    .prepare('SELECT id, name, color_index, is_me, created_at, updated_at FROM users WHERE normalized_name = ?')
    .get(normalized) as
    | {
        id: string;
        name: string;
        color_index: number;
        is_me: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (existing) {
    const nextIsMe = input.is_me ? 1 : existing.is_me;
    db.prepare('UPDATE users SET name = ?, is_me = ?, updated_at = ? WHERE id = ?').run(
      cleanName,
      nextIsMe,
      now,
      existing.id,
    );
    return {
      id: existing.id,
      name: cleanName,
      color_index: existing.color_index,
      is_me: Boolean(nextIsMe),
      created_at: existing.created_at,
      updated_at: now,
    };
  }

  const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
  const id = makeUserId(normalized);
  const colorIndex = input.color_index ?? countRow.count % 8;
  const isMe = input.is_me ? 1 : 0;

  db.prepare(
    'INSERT INTO users (id, name, normalized_name, color_index, is_me, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(id, cleanName, normalized, colorIndex, isMe, now, now);

  return {
    id,
    name: cleanName,
    color_index: colorIndex,
    is_me: Boolean(isMe),
    created_at: now,
    updated_at: now,
  };
}

export function upsertUsersFromParticipants(participants: Participant[]): StoredUser[] {
  return participants.map((p) =>
    upsertUser({
      name: p.name,
      color_index: p.color_index,
      is_me: p.is_me,
    }),
  );
}

export function listUsers(): StoredUser[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, name, color_index, is_me, created_at, updated_at FROM users ORDER BY is_me DESC, name ASC')
    .all() as Array<{
    id: string;
    name: string;
    color_index: number;
    is_me: number;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    color_index: r.color_index,
    is_me: Boolean(r.is_me),
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}

export function getStoredExpense(id: string): ExpenseState | undefined {
  const db = getDb();
  const row = db.prepare('SELECT state_json FROM expenses WHERE id = ?').get(id) as
    | { state_json: string }
    | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.state_json) as ExpenseState;
  } catch {
    return undefined;
  }
}

export function saveStoredExpense(expense: ExpenseState): ExpenseState {
  const db = getDb();
  const json = JSON.stringify(expense);
  db.prepare(
    `INSERT INTO expenses (id, title, state_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       state_json = excluded.state_json,
       updated_at = excluded.updated_at`,
  ).run(expense.id, expense.title, json, expense.created_at, expense.updated_at);
  return expense;
}

export function deleteStoredExpense(id: string): void {
  const db = getDb();
  db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
}

export function recordExpenseToLedger(
  expense: ExpenseState,
  calculation: CalculationResult,
  settlement: SettlementPlan,
): PaymentHistoryEntry {
  const db = getDb();
  const now = new Date().toISOString();

  // Ensure every participant exists in the long-term users table and map participant.id -> user
  const userByParticipantId = new Map<string, StoredUser>();
  for (const p of expense.participants) {
    const u = upsertUser({ name: p.name, color_index: p.color_index, is_me: p.is_me });
    userByParticipantId.set(p.id, u);
  }

  const payments = expense.payments
    .filter((pay) => pay.amount > 0)
    .map((pay) => {
      const user = userByParticipantId.get(pay.participant_id);
      const pName = expense.participants.find((p) => p.id === pay.participant_id)?.name ?? 'Unknown';
      return {
        user_id: user?.id ?? makeUserId(normalizeUserName(pName)),
        name: user?.name ?? pName,
        amount: pay.amount,
        note: pay.note,
      };
    });

  const transfers = settlement.transfers.map((tx) => {
    const fromUser = userByParticipantId.get(tx.from_participant_id);
    const toUser = userByParticipantId.get(tx.to_participant_id);
    return {
      from_user_id: fromUser?.id ?? makeUserId(normalizeUserName(tx.from_name)),
      from_name: fromUser?.name ?? tx.from_name,
      to_user_id: toUser?.id ?? makeUserId(normalizeUserName(tx.to_name)),
      to_name: toUser?.name ?? tx.to_name,
      amount: tx.amount,
    };
  });

  const existing = db
    .prepare('SELECT id FROM payment_history WHERE expense_id = ?')
    .get(expense.id) as { id: string } | undefined;

  const historyId = existing?.id ?? `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  db.exec('BEGIN');
  try {
    if (existing) {
      db.prepare('DELETE FROM ledger_entries WHERE history_id = ?').run(historyId);
      db.prepare(
        `UPDATE payment_history
         SET title = ?, currency = ?, bill_total = ?, kind = 'expense', payments_json = ?, transfers_json = ?, recorded_at = ?
         WHERE id = ?`,
      ).run(
        expense.title,
        calculation.currency,
        calculation.bill_total,
        JSON.stringify(payments),
        JSON.stringify(transfers),
        now,
        historyId,
      );
    } else {
      db.prepare(
        `INSERT INTO payment_history (id, expense_id, title, currency, bill_total, kind, payments_json, transfers_json, recorded_at)
         VALUES (?, ?, ?, ?, ?, 'expense', ?, ?, ?)`,
      ).run(
        historyId,
        expense.id,
        expense.title,
        calculation.currency,
        calculation.bill_total,
        JSON.stringify(payments),
        JSON.stringify(transfers),
        now,
      );
    }

    const insertEntry = db.prepare(
      `INSERT INTO ledger_entries (id, history_id, expense_id, from_user_id, from_name, to_user_id, to_name, currency, amount_minor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    transfers.forEach((tx, idx) => {
      const minor = Number(toMinorUnits(tx.amount));
      if (minor > 0) {
        insertEntry.run(
          `led_${historyId}_${idx + 1}`,
          historyId,
          expense.id,
          tx.from_user_id,
          tx.from_name,
          tx.to_user_id,
          tx.to_name,
          calculation.currency,
          minor,
          now,
        );
      }
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    id: historyId,
    expense_id: expense.id,
    title: expense.title,
    currency: calculation.currency,
    bill_total: calculation.bill_total,
    kind: 'expense',
    payments,
    transfers,
    recorded_at: now,
  };
}

export function settleLongTermPair(input: {
  from_user_id: string;
  to_user_id: string;
  currency: CurrencyCode;
  amount: number;
}): PaymentHistoryEntry {
  const db = getDb();
  const now = new Date().toISOString();
  const fromUser = db
    .prepare('SELECT id, name FROM users WHERE id = ?')
    .get(input.from_user_id) as { id: string; name: string } | undefined;
  const toUser = db
    .prepare('SELECT id, name FROM users WHERE id = ?')
    .get(input.to_user_id) as { id: string; name: string } | undefined;

  const fromName = fromUser?.name ?? input.from_user_id;
  const toName = toUser?.name ?? input.to_user_id;

  const historyId = `hist_settle_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const expenseId = `settle_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const title = `Settled: ${fromName} → ${toName}`;

  const payments = [{ user_id: input.from_user_id, name: fromName, amount: input.amount, note: 'Long-term settlement' }];
  const transfers = [
    {
      from_user_id: input.from_user_id,
      from_name: fromName,
      to_user_id: input.to_user_id,
      to_name: toName,
      amount: input.amount,
    },
  ];

  // Offsetting ledger entry reverses the debt (to_user -> from_user) so net balance zeros out
  const minor = Number(toMinorUnits(input.amount));

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO payment_history (id, expense_id, title, currency, bill_total, kind, payments_json, transfers_json, recorded_at)
       VALUES (?, ?, ?, ?, ?, 'settlement', ?, ?, ?)`,
    ).run(
      historyId,
      expenseId,
      title,
      input.currency,
      input.amount,
      JSON.stringify(payments),
      JSON.stringify(transfers),
      now,
    );

    db.prepare(
      `INSERT INTO ledger_entries (id, history_id, expense_id, from_user_id, from_name, to_user_id, to_name, currency, amount_minor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `led_${historyId}_1`,
      historyId,
      expenseId,
      input.to_user_id,
      toName,
      input.from_user_id,
      fromName,
      input.currency,
      minor,
      now,
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    id: historyId,
    expense_id: expenseId,
    title,
    currency: input.currency,
    bill_total: input.amount,
    kind: 'settlement',
    payments,
    transfers,
    recorded_at: now,
  };
}

export function listPaymentHistory(): PaymentHistoryEntry[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT id, expense_id, title, currency, bill_total, kind, payments_json, transfers_json, recorded_at FROM payment_history ORDER BY recorded_at DESC',
    )
    .all() as Array<{
    id: string;
    expense_id: string;
    title: string;
    currency: CurrencyCode;
    bill_total: number;
    kind: 'expense' | 'settlement';
    payments_json: string;
    transfers_json: string;
    recorded_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    expense_id: r.expense_id,
    title: r.title,
    currency: r.currency,
    bill_total: r.bill_total,
    kind: r.kind,
    payments: JSON.parse(r.payments_json),
    transfers: JSON.parse(r.transfers_json),
    recorded_at: r.recorded_at,
  }));
}

/**
 * Computes simplified long-term "who owes who" balances per currency using exact BigInt minor units.
 */
export function computeLongTermBalances(): LongTermDebt[] {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT from_user_id, from_name, to_user_id, to_name, currency, amount_minor FROM ledger_entries',
    )
    .all() as Array<{
    from_user_id: string;
    from_name: string;
    to_user_id: string;
    to_name: string;
    currency: CurrencyCode;
    amount_minor: number;
  }>;

  const byCurrency = new Map<CurrencyCode, Map<string, { name: string; net: bigint }>>();

  for (const row of rows) {
    let userMap = byCurrency.get(row.currency);
    if (!userMap) {
      userMap = new Map();
      byCurrency.set(row.currency, userMap);
    }

    const amount = BigInt(row.amount_minor);
    const fromEntry = userMap.get(row.from_user_id) ?? { name: row.from_name, net: 0n };
    fromEntry.net -= amount;
    userMap.set(row.from_user_id, fromEntry);

    const toEntry = userMap.get(row.to_user_id) ?? { name: row.to_name, net: 0n };
    toEntry.net += amount;
    userMap.set(row.to_user_id, toEntry);
  }

  const debts: LongTermDebt[] = [];

  for (const [currency, userMap] of byCurrency.entries()) {
    const debtors: Array<{ user_id: string; name: string; balance: bigint }> = [];
    const creditors: Array<{ user_id: string; name: string; balance: bigint }> = [];

    for (const [userId, info] of userMap.entries()) {
      if (info.net < 0n) {
        debtors.push({ user_id: userId, name: info.name, balance: -info.net });
      } else if (info.net > 0n) {
        creditors.push({ user_id: userId, name: info.name, balance: info.net });
      }
    }

    while (debtors.length > 0 && creditors.length > 0) {
      debtors.sort((a, b) =>
        b.balance !== a.balance ? (b.balance > a.balance ? 1 : -1) : a.name.localeCompare(b.name),
      );
      creditors.sort((a, b) =>
        b.balance !== a.balance ? (b.balance > a.balance ? 1 : -1) : a.name.localeCompare(b.name),
      );

      const debtor = debtors[0];
      const creditor = creditors[0];
      const amount = debtor.balance < creditor.balance ? debtor.balance : creditor.balance;

      if (amount > 0n) {
        debts.push({
          id: `debt_${currency}_${debtor.user_id}_${creditor.user_id}`,
          from_user_id: debtor.user_id,
          from_name: debtor.name,
          to_user_id: creditor.user_id,
          to_name: creditor.name,
          currency,
          amount: fromMinorUnits(amount),
        });
      }

      debtor.balance -= amount;
      creditor.balance -= amount;
      if (debtor.balance === 0n) debtors.shift();
      if (creditor.balance === 0n) creditors.shift();
    }
  }

  return debts;
}

export function deleteHistoryEntry(historyId: string): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM payment_history WHERE id = ?').run(historyId);
  return res.changes > 0;
}

export function clearLedgerData(scope: 'balances' | 'history' | 'all'): void {
  const db = getDb();
  db.exec('BEGIN');
  try {
    if (scope === 'balances') {
      db.exec('DELETE FROM ledger_entries;');
    } else if (scope === 'history') {
      db.exec('DELETE FROM ledger_entries; DELETE FROM payment_history;');
    } else if (scope === 'all') {
      db.exec('DELETE FROM ledger_entries; DELETE FROM payment_history; DELETE FROM users;');
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getLedgerSnapshot(): LedgerResponse {
  return {
    users: listUsers(),
    history: listPaymentHistory(),
    balances: computeLongTermBalances(),
  };
}
