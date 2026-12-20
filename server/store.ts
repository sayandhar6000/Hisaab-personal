import type { ExpenseState } from '../src/shared/types.ts';

const MAX_SESSIONS = 200;
const sessions = new Map<string, ExpenseState>();

export function getExpense(id: string): ExpenseState | undefined {
  return sessions.get(id);
}

export function saveExpense(expense: ExpenseState): ExpenseState {
  if (sessions.size >= MAX_SESSIONS && !sessions.has(expense.id)) {
    const oldestKey = sessions.keys().next().value;
    if (oldestKey) sessions.delete(oldestKey);
  }
  sessions.set(expense.id, expense);
  return expense;
}

export function deleteExpense(id: string): void {
  sessions.delete(id);
}
