import type { ExpenseState } from '../src/shared/types.ts';
import { deleteStoredExpense, getStoredExpense, saveStoredExpense } from './db.ts';

export function getExpense(id: string): ExpenseState | undefined {
  return getStoredExpense(id);
}

export function saveExpense(expense: ExpenseState): ExpenseState {
  return saveStoredExpense(expense);
}

export function deleteExpense(id: string): void {
  deleteStoredExpense(id);
}
