import type {
  CalculationResult,
  ExpenseSnapshot,
  ExpenseState,
  ItemAllocation,
  ItemShareBreakdown,
  Participant,
  ParticipantShare,
  PaymentEntry,
  SettlementPlan,
  SettlementTransfer,
  StructuredCommandAction,
  WorkspaceFocus,
} from '../src/shared/types.ts';
import { createDemoExpense, createEmptyExpense } from './demo.ts';
import {
  absMinor,
  allocateProportionalMinor,
  formatMinorINR,
  fromMinorUnits,
  splitEqualMinor,
  sumMinor,
  toMinorUnits,
  toWeightUnits,
} from './money.ts';

const MAX_UNDO = 25;

function cloneSnapshot(state: ExpenseState): ExpenseSnapshot {
  return {
    receipt: state.receipt
      ? {
          ...state.receipt,
          items: state.receipt.items.map((i) => ({ ...i })),
          uncertain_fields: [...state.receipt.uncertain_fields],
        }
      : null,
    participants: state.participants.map((p) => ({ ...p })),
    allocations: state.allocations.map((a) => ({
      ...a,
      participant_ids: [...a.participant_ids],
      weights: a.weights ? { ...a.weights } : undefined,
      exact_amounts: a.exact_amounts ? { ...a.exact_amounts } : undefined,
    })),
    payments: state.payments.map((p) => ({ ...p })),
    charge_overrides: state.charge_overrides.map((o) => ({
      ...o,
      participant_ids: [...o.participant_ids],
      weights: o.weights ? { ...o.weights } : undefined,
    })),
  };
}

function pushUndo(state: ExpenseState): ExpenseSnapshot[] {
  const next = [...state.undo_stack, cloneSnapshot(state)];
  return next.length > MAX_UNDO ? next.slice(next.length - MAX_UNDO) : next;
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function slugId(prefix: string, name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return `${prefix}_${base || 'item'}_${Math.random().toString(36).slice(2, 6)}`;
}

export function findParticipantByName(participants: Participant[], query: string): Participant | null {
  const clean = query.trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'me' || clean === 'i' || clean === 'myself') {
    return participants.find((p) => p.is_me) ?? participants[0] ?? null;
  }
  const exact = participants.find((p) => p.name.toLowerCase() === clean);
  if (exact) return exact;
  return (
    participants.find(
      (p) => p.name.toLowerCase().startsWith(clean) || clean.startsWith(p.name.toLowerCase()),
    ) ?? null
  );
}

export function findItemByQuery(
  items: NonNullable<ExpenseState['receipt']>['items'],
  query: string,
) {
  const clean = query.trim().toLowerCase();
  if (!clean) return null;

  // Support 1-based item index references: "item 7", "#7", "7"
  const idxMatch = clean.match(/^(?:item\s*#?\s*|#)?(\d+)$/i);
  if (idxMatch) {
    const idx = Number(idxMatch[1]) - 1;
    if (idx >= 0 && idx < items.length) {
      return items[idx];
    }
  }

  const exact = items.find((i) => i.name.toLowerCase() === clean || i.id.toLowerCase() === clean);
  if (exact) return exact;
  const contains = items.find((i) => i.name.toLowerCase().includes(clean));
  if (contains) return contains;
  const tokens = clean.split(/\s+/).filter((t) => t.length > 2);
  if (tokens.length > 0) {
    return (
      items.find((i) => tokens.some((tok) => i.name.toLowerCase().includes(tok))) ?? null
    );
  }
  return null;
}

/**
 * Deterministic financial calculation engine using exact BigInt minor units (paise).
 * Zero floating-point arithmetic is used in any intermediate share or balance calculation.
 */
export function calculateExpense(expense: ExpenseState): CalculationResult {
  const receipt = expense.receipt;
  const currency = receipt?.currency ?? 'INR';
  const participants = expense.participants;
  const validation_errors: string[] = [];
  const warnings: string[] = [];

  if (!receipt) {
    return {
      currency,
      subtotal: 0,
      items_sum: 0,
      tax: 0,
      service_charge: 0,
      discount: 0,
      bill_total: 0,
      total_allocated: 0,
      total_paid: 0,
      unallocated_item_ids: [],
      payment_discrepancy: 0,
      totals_reconciled: true,
      shares_reconciled: true,
      payments_reconciled: true,
      is_ready_to_settle: false,
      shares: participants.map((p) => ({
        participant_id: p.id,
        name: p.name,
        pre_tax_share: 0,
        tax_share: 0,
        service_charge_share: 0,
        discount_share: 0,
        final_share: 0,
        amount_paid: 0,
        net_balance: 0,
        item_breakdown: [],
      })),
      validation_errors: ['Add or scan a receipt to calculate shares.'],
      warnings: [],
      rounding_note:
        'Uses exact integer paise arithmetic with Largest Remainder residual allocation so shares always equal the bill total.',
    };
  }

  const itemsSumMinor = sumMinor(receipt.items.map((item) => toMinorUnits(item.total_price)));
  const subtotalMinor = toMinorUnits(receipt.subtotal);
  const taxMinor = toMinorUnits(receipt.tax);
  const serviceChargeMinor = toMinorUnits(receipt.service_charge);
  const discountMinor = toMinorUnits(receipt.discount);
  const expectedBillMinor = itemsSumMinor + taxMinor + serviceChargeMinor - discountMinor;
  const billTotalMinor = toMinorUnits(receipt.total);

  if (receipt.items.length === 0) {
    validation_errors.push('Receipt has no line items yet.');
  }

  if (itemsSumMinor !== subtotalMinor) {
    warnings.push(
      `Line items sum to ${formatMinorINR(itemsSumMinor)}, which differs from printed subtotal ${formatMinorINR(subtotalMinor)}. Calculations use the line item total.`,
    );
  }

  const totals_reconciled = expectedBillMinor === billTotalMinor;
  if (!totals_reconciled) {
    const diff = billTotalMinor - expectedBillMinor;
    validation_errors.push(
      `Receipt total (${formatMinorINR(billTotalMinor)}) does not match items + tax + service charge − discount (${formatMinorINR(expectedBillMinor)}). Discrepancy: ${formatMinorINR(diff)}.`,
    );
  }

  // Check duplicate participant IDs / names
  const seenNames = new Set<string>();
  for (const p of participants) {
    const key = p.name.toLowerCase();
    if (seenNames.has(key)) {
      validation_errors.push(`Duplicate participant detected: "${p.name}".`);
    }
    seenNames.add(key);
  }

  const validParticipantIds = new Set(participants.map((p) => p.id));
  const preTaxMap = new Map<string, bigint>();
  const breakdownMap = new Map<string, ItemShareBreakdown[]>();

  for (const p of participants) {
    preTaxMap.set(p.id, 0n);
    breakdownMap.set(p.id, []);
  }

  const allocationByItem = new Map<string, ItemAllocation>();
  for (const alloc of expense.allocations) {
    allocationByItem.set(alloc.item_id, alloc);
  }

  const unallocated_item_ids: string[] = [];

  for (const item of receipt.items) {
    const itemMinor = toMinorUnits(item.total_price);
    const alloc = allocationByItem.get(item.id);
    if (!alloc || alloc.participant_ids.length === 0) {
      unallocated_item_ids.push(item.id);
      continue;
    }

    const activeIds = alloc.participant_ids.filter((id) => validParticipantIds.has(id));
    const uniqueIds = Array.from(new Set(activeIds));
    if (uniqueIds.length === 0) {
      unallocated_item_ids.push(item.id);
      continue;
    }

    let itemSharesMinor: bigint[] = [];
    let detailLabel = '';

    if (alloc.mode === 'equal') {
      itemSharesMinor = splitEqualMinor(itemMinor, uniqueIds.length);
      detailLabel = uniqueIds.length === 1 ? 'Solo' : `Split ${uniqueIds.length} ways`;
    } else if (alloc.mode === 'shares' || alloc.mode === 'quantity') {
      const weightsRaw = uniqueIds.map((id) => alloc.weights?.[id] ?? 1);
      const weights = toWeightUnits(weightsRaw);
      const totalWeight = weightsRaw.reduce((a, b) => a + b, 0);
      itemSharesMinor = allocateProportionalMinor(itemMinor, weights);
      detailLabel =
        alloc.mode === 'quantity'
          ? `Qty share`
          : `Weighted (${totalWeight} parts)`;
    } else if (alloc.mode === 'exact') {
      const exacts = uniqueIds.map((id) => toMinorUnits(alloc.exact_amounts?.[id] ?? 0));
      const exactSum = sumMinor(exacts);
      if (exactSum !== itemMinor) {
        validation_errors.push(
          `Exact allocation for "${item.name}" sums to ${formatMinorINR(exactSum)} instead of ${formatMinorINR(itemMinor)}.`,
        );
      }
      itemSharesMinor = exacts;
      detailLabel = 'Exact split';
    }

    for (let i = 0; i < uniqueIds.length; i++) {
      const pid = uniqueIds[i];
      const shareMinor = itemSharesMinor[i];
      preTaxMap.set(pid, (preTaxMap.get(pid) ?? 0n) + shareMinor);
      const qtySuffix =
        alloc.mode === 'quantity' && alloc.weights?.[pid] !== undefined
          ? ` (${alloc.weights[pid]}x)`
          : '';
      breakdownMap.get(pid)?.push({
        item_id: item.id,
        item_name: item.name,
        amount: fromMinorUnits(shareMinor),
        detail: `${detailLabel}${qtySuffix}`,
      });
    }
  }

  if (unallocated_item_ids.length > 0 && participants.length > 0) {
    const names = unallocated_item_ids
      .map((id) => receipt.items.find((i) => i.id === id)?.name ?? id)
      .join(', ');
    validation_errors.push(`Unallocated items remaining: ${names}.`);
  } else if (participants.length === 0) {
    validation_errors.push('Add at least one participant to split this bill.');
  }

  // Helper to distribute tax, service charge, and discount cleanly
  const distributeExtra = (
    chargeType: 'tax' | 'service_charge' | 'discount',
    amountMinor: bigint,
  ): Map<string, bigint> => {
    const result = new Map<string, bigint>();
    for (const p of participants) result.set(p.id, 0n);
    if (amountMinor === 0n || participants.length === 0) return result;

    const override = expense.charge_overrides.find((o) => o.type === chargeType);
    if (override) {
      const validIds = Array.from(
        new Set(override.participant_ids.filter((id) => validParticipantIds.has(id))),
      );
      if (validIds.length > 0) {
        const shares = override.weights
          ? allocateProportionalMinor(
              amountMinor,
              toWeightUnits(validIds.map((id) => override.weights?.[id] ?? 1)),
            )
          : splitEqualMinor(amountMinor, validIds.length);
        validIds.forEach((id, idx) => result.set(id, shares[idx]));
        return result;
      }
    }

    // Default: proportional to pre-tax consumption
    const weights = participants.map((p) => preTaxMap.get(p.id) ?? 0n);
    const allocated = allocateProportionalMinor(amountMinor, weights);
    participants.forEach((p, idx) => result.set(p.id, allocated[idx]));
    return result;
  };

  const taxMap = distributeExtra('tax', taxMinor);
  const serviceMap = distributeExtra('service_charge', serviceChargeMinor);
  const discountMap = distributeExtra('discount', discountMinor);

  // Aggregate payments per participant
  const paidMap = new Map<string, bigint>();
  for (const p of participants) paidMap.set(p.id, 0n);

  let orphanPaymentMinor = 0n;
  for (const pay of expense.payments) {
    const amtMinor = toMinorUnits(pay.amount);
    if (amtMinor < 0n) {
      validation_errors.push(`Negative payment detected (${formatMinorINR(amtMinor)}).`);
      continue;
    }
    if (validParticipantIds.has(pay.participant_id)) {
      paidMap.set(pay.participant_id, (paidMap.get(pay.participant_id) ?? 0n) + amtMinor);
    } else {
      orphanPaymentMinor += amtMinor;
      warnings.push(`A payment of ${formatMinorINR(amtMinor)} references a removed participant.`);
    }
  }

  const shares: ParticipantShare[] = participants.map((p) => {
    const preTax = preTaxMap.get(p.id) ?? 0n;
    const tax = taxMap.get(p.id) ?? 0n;
    const service = serviceMap.get(p.id) ?? 0n;
    const discount = discountMap.get(p.id) ?? 0n;
    const finalShare = preTax + tax + service - discount;
    const paid = paidMap.get(p.id) ?? 0n;
    const netBalance = paid - finalShare;

    return {
      participant_id: p.id,
      name: p.name,
      pre_tax_share: fromMinorUnits(preTax),
      tax_share: fromMinorUnits(tax),
      service_charge_share: fromMinorUnits(service),
      discount_share: fromMinorUnits(discount),
      final_share: fromMinorUnits(finalShare),
      amount_paid: fromMinorUnits(paid),
      net_balance: fromMinorUnits(netBalance),
      item_breakdown: breakdownMap.get(p.id) ?? [],
    };
  });

  const totalAllocatedMinor = sumMinor(
    shares.map((s) => toMinorUnits(s.final_share)),
  );
  const totalPaidMinor =
    sumMinor(shares.map((s) => toMinorUnits(s.amount_paid))) + orphanPaymentMinor;

  const targetTotalMinor = totals_reconciled ? billTotalMinor : expectedBillMinor;
  const shares_reconciled =
    participants.length > 0 &&
    unallocated_item_ids.length === 0 &&
    totalAllocatedMinor === targetTotalMinor;

  const paymentDiscrepancyMinor = totalPaidMinor - targetTotalMinor;
  const payments_reconciled = paymentDiscrepancyMinor === 0n && orphanPaymentMinor === 0n;

  if (!payments_reconciled) {
    if (totalPaidMinor === 0n) {
      validation_errors.push(
        `No payments recorded yet. Enter who paid the ${formatMinorINR(targetTotalMinor)} bill.`,
      );
    } else if (paymentDiscrepancyMinor < 0n) {
      validation_errors.push(
        `Payments are short by ${formatMinorINR(absMinor(paymentDiscrepancyMinor))}. Recorded ${formatMinorINR(totalPaidMinor)} of ${formatMinorINR(targetTotalMinor)}.`,
      );
    } else if (paymentDiscrepancyMinor > 0n) {
      validation_errors.push(
        `Payments exceed the bill total by ${formatMinorINR(paymentDiscrepancyMinor)}. Recorded ${formatMinorINR(totalPaidMinor)} for a ${formatMinorINR(targetTotalMinor)} bill.`,
      );
    }
  }

  const is_ready_to_settle =
    receipt.items.length > 0 &&
    participants.length > 0 &&
    unallocated_item_ids.length === 0 &&
    totals_reconciled &&
    shares_reconciled &&
    payments_reconciled &&
    validation_errors.length === 0;

  return {
    currency,
    subtotal: fromMinorUnits(subtotalMinor),
    items_sum: fromMinorUnits(itemsSumMinor),
    tax: fromMinorUnits(taxMinor),
    service_charge: fromMinorUnits(serviceChargeMinor),
    discount: fromMinorUnits(discountMinor),
    bill_total: fromMinorUnits(targetTotalMinor),
    total_allocated: fromMinorUnits(totalAllocatedMinor),
    total_paid: fromMinorUnits(totalPaidMinor),
    unallocated_item_ids,
    payment_discrepancy: fromMinorUnits(paymentDiscrepancyMinor),
    totals_reconciled,
    shares_reconciled,
    payments_reconciled,
    is_ready_to_settle,
    shares,
    validation_errors,
    warnings,
    rounding_note:
      'Exact integer paise arithmetic with Largest Remainder allocation guarantees shares sum to the bill total.',
  };
}

/**
 * Greedy debtor-creditor settlement optimizer.
 * Matches largest remaining debtor against largest remaining creditor (tie-broken by name)
 * until all balances hit exactly ₹0.00.
 */
export function optimizeSettlement(calc: CalculationResult): SettlementPlan {
  interface Node {
    participant_id: string;
    name: string;
    balance: bigint;
  }

  const initialBalances = calc.shares.map((s) => ({
    participant_id: s.participant_id,
    name: s.name,
    net: toMinorUnits(s.net_balance),
  }));

  const postBalances = new Map<string, bigint>();
  const creditors: Node[] = [];
  const debtors: Node[] = [];

  for (const item of initialBalances) {
    postBalances.set(item.participant_id, item.net);
    if (item.net > 0n) {
      creditors.push({ participant_id: item.participant_id, name: item.name, balance: item.net });
    } else if (item.net < 0n) {
      debtors.push({ participant_id: item.participant_id, name: item.name, balance: -item.net });
    }
  }

  const transfers: SettlementTransfer[] = [];

  while (debtors.length > 0 && creditors.length > 0) {
    // Deterministic sorting: largest amount first, then alphabetical name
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
      transfers.push({
        id: `tx_${transfers.length + 1}_${debtor.participant_id}_${creditor.participant_id}`,
        from_participant_id: debtor.participant_id,
        from_name: debtor.name,
        to_participant_id: creditor.participant_id,
        to_name: creditor.name,
        amount: fromMinorUnits(amount),
      });

      postBalances.set(debtor.participant_id, (postBalances.get(debtor.participant_id) ?? 0n) + amount);
      postBalances.set(creditor.participant_id, (postBalances.get(creditor.participant_id) ?? 0n) - amount);
    }

    debtor.balance -= amount;
    creditor.balance -= amount;

    if (debtor.balance === 0n) debtors.shift();
    if (creditor.balance === 0n) creditors.shift();
  }

  const participant_final_balances = initialBalances.map((item) => ({
    participant_id: item.participant_id,
    name: item.name,
    net_balance: fromMinorUnits(item.net),
    post_settlement_balance: fromMinorUnits(postBalances.get(item.participant_id) ?? 0n),
  }));

  const all_settled = participant_final_balances.every((b) => b.post_settlement_balance === 0);

  return {
    transfers,
    transfer_count: transfers.length,
    participant_final_balances,
    all_settled,
    algorithm_note:
      'Optimized settlement plan computed with a greedy debtor-creditor matching algorithm (minimizes transfers greedily; not guaranteed globally minimal for every subset-sum configuration).',
  };
}

export interface ActionApplyResult {
  expense: ExpenseState;
  summary: string[];
  focus: WorkspaceFocus;
  needs_clarification: boolean;
  clarification_question?: string;
}

export function countUnallocatedItems(state: ExpenseState): number {
  if (!state.receipt || state.receipt.items.length === 0) return 0;
  const validIds = new Set(state.participants.map((p) => p.id));
  let unallocated = 0;
  for (const item of state.receipt.items) {
    const alloc = state.allocations.find((a) => a.item_id === item.id);
    const hasValid = alloc?.participant_ids.some((id) => validIds.has(id)) ?? false;
    if (!hasValid) unallocated += 1;
  }
  return unallocated;
}

export function resolvePaymentFocus(state: ExpenseState): WorkspaceFocus {
  const calc = calculateExpense(state);
  return calc.is_ready_to_settle ? 'settlement' : 'payments';
}

export function resolveAllocationFocus(
  prevUnallocated: number,
  state: ExpenseState,
  preferAdvance = false,
): WorkspaceFocus {
  if (!state.receipt || state.receipt.items.length === 0 || state.participants.length === 0) {
    return 'allocations';
  }
  const nextUnallocated = countUnallocatedItems(state);
  if (nextUnallocated === 0 && (prevUnallocated > 0 || preferAdvance)) {
    const calc = calculateExpense(state);
    return calc.is_ready_to_settle ? 'settlement' : 'payments';
  }
  return 'allocations';
}

export { pushUndo };

/**
 * Pure immutable state transition engine. Applies validated structured actions
 * without ever trusting AI-computed dollar/rupee totals.
 */
export function applyActions(
  current: ExpenseState,
  actions: StructuredCommandAction[],
): ActionApplyResult {
  let state: ExpenseState = {
    ...current,
    receipt: current.receipt
      ? { ...current.receipt, items: current.receipt.items.map((i) => ({ ...i })), uncertain_fields: [...current.receipt.uncertain_fields] }
      : null,
    participants: current.participants.map((p) => ({ ...p })),
    allocations: current.allocations.map((a) => ({
      ...a,
      participant_ids: [...a.participant_ids],
      weights: a.weights ? { ...a.weights } : undefined,
      exact_amounts: a.exact_amounts ? { ...a.exact_amounts } : undefined,
    })),
    payments: current.payments.map((p) => ({ ...p })),
    charge_overrides: current.charge_overrides.map((o) => ({
      ...o,
      participant_ids: [...o.participant_ids],
      weights: o.weights ? { ...o.weights } : undefined,
    })),
    undo_stack: [...current.undo_stack],
    messages: [...current.messages],
  };

  const summary: string[] = [];
  let focus: WorkspaceFocus = state.focus;
  let needs_clarification = false;
  let clarification_question: string | undefined;
  let pushedUndo = false;

  const ensureUndoSaved = () => {
    if (!pushedUndo) {
      state.undo_stack = pushUndo(current);
      pushedUndo = true;
    }
  };

  const addParticipantIfNew = (rawName: string, isMe = false): Participant | null => {
    const clean = normalizeName(rawName);
    if (!clean) return null;
    const existing = state.participants.find(
      (p) => p.name.toLowerCase() === clean.toLowerCase(),
    );
    if (existing) return null;
    const participant: Participant = {
      id: slugId('p', clean),
      name: clean,
      color_index: state.participants.length % 8,
      is_me: isMe || undefined,
    };
    state.participants.push(participant);
    return participant;
  };

  for (const action of actions) {
    switch (action.type) {
      case 'load_demo': {
        const demo = createDemoExpense(state.id);
        return {
          expense: demo,
          summary: ['Loaded Cafe Central demo (₹1,650)'],
          focus: 'settlement',
          needs_clarification: false,
        };
      }

      case 'new_expense': {
        const empty = createEmptyExpense();
        return {
          expense: empty,
          summary: ['Started a new expense workspace'],
          focus: 'overview',
          needs_clarification: false,
        };
      }

      case 'undo_last': {
        if (state.undo_stack.length === 0) {
          summary.push('Nothing to undo yet');
        } else {
          const previous = state.undo_stack.pop()!;
          state.receipt = previous.receipt;
          state.participants = previous.participants;
          state.allocations = previous.allocations;
          state.payments = previous.payments;
          state.charge_overrides = previous.charge_overrides;
          state.title = previous.receipt?.restaurant ?? 'Untitled Expense';
          summary.push('Reverted the last change');
          pushedUndo = true;
        }
        break;
      }

      case 'add_participants': {
        ensureUndoSaved();
        const added: string[] = [];
        for (const name of action.names) {
          const p = addParticipantIfNew(name, false);
          if (p) added.push(p.name);
        }
        if (action.include_me && !state.participants.some((p) => p.is_me)) {
          const me = addParticipantIfNew('You', true);
          if (me) added.push(me.name);
        }
        if (added.length > 0) {
          summary.push(`Added ${added.join(', ')}`);
          focus = state.receipt && state.receipt.items.length > 0 ? 'allocations' : 'participants';
        } else {
          summary.push('No new participants added (names already exist)');
        }
        break;
      }

      case 'remove_participant': {
        const target = findParticipantByName(state.participants, action.name);
        if (!target) {
          summary.push(`Could not find participant "${action.name}"`);
          break;
        }
        ensureUndoSaved();
        state.participants = state.participants.filter((p) => p.id !== target.id);
        state.allocations = state.allocations
          .map((a) => {
            const nextIds = a.participant_ids.filter((id) => id !== target.id);
            const nextWeights = a.weights ? { ...a.weights } : undefined;
            if (nextWeights) delete nextWeights[target.id];
            const nextExacts = a.exact_amounts ? { ...a.exact_amounts } : undefined;
            if (nextExacts) delete nextExacts[target.id];
            return {
              ...a,
              participant_ids: nextIds,
              weights: nextWeights,
              exact_amounts: nextExacts,
            };
          })
          .filter((a) => a.participant_ids.length > 0);
        state.payments = state.payments.filter((pay) => pay.participant_id !== target.id);
        state.charge_overrides = state.charge_overrides
          .map((o) => ({
            ...o,
            participant_ids: o.participant_ids.filter((id) => id !== target.id),
          }))
          .filter((o) => o.participant_ids.length > 0);
        if (state.highlighted_participant_id === target.id) {
          state.highlighted_participant_id = null;
        }
        summary.push(`Removed ${target.name} and updated splits`);
        focus = 'participants';
        break;
      }

      case 'allocate_item': {
        if (!state.receipt || state.receipt.items.length === 0) {
          needs_clarification = true;
          clarification_question = 'Upload a receipt or load the demo first so I know which items to allocate.';
          break;
        }
        if (state.participants.length === 0) {
          needs_clarification = true;
          clarification_question = 'Who is sharing this bill? Add participant names first.';
          break;
        }
        const queries =
          action.item_queries && action.item_queries.length > 0
            ? action.item_queries
            : action.item_query
              ? [action.item_query]
              : [];
        const matchedItems = queries
          .map((q) => findItemByQuery(state.receipt!.items, q))
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

        if (matchedItems.length === 0) {
          needs_clarification = true;
          clarification_question = `I couldn't match "${queries.join(', ')}" on the receipt. Available items: ${state.receipt.items.map((i, idx) => `${idx + 1}. ${i.name}`).join(', ')}.`;
          break;
        }

        const prevUnallocated = countUnallocatedItems(state);
        let allocatedCount = 0;

        for (const item of matchedItems) {
          let targetIds: string[] = [];
          if (action.all_participants) {
            targetIds = state.participants.map((p) => p.id);
          } else if (action.exclude_names && action.exclude_names.length > 0 && action.participant_names.length === 0) {
            const excluded = new Set(
              action.exclude_names
                .map((n) => findParticipantByName(state.participants, n)?.id)
                .filter(Boolean) as string[],
            );
            const existingAlloc = state.allocations.find((a) => a.item_id === item.id);
            const baseIds =
              existingAlloc && existingAlloc.participant_ids.length > 0
                ? existingAlloc.participant_ids
                : state.participants.map((p) => p.id);
            targetIds = baseIds.filter((id) => !excluded.has(id));
          } else {
            const unknownNames: string[] = [];
            for (const rawName of action.participant_names) {
              const p = findParticipantByName(state.participants, rawName);
              if (p) targetIds.push(p.id);
              else unknownNames.push(rawName);
            }
            if (unknownNames.length > 0 && targetIds.length === 0) {
              needs_clarification = true;
              clarification_question = `I don't see ${unknownNames.join(', ')} in the group yet. Should I add them?`;
              break;
            }
            if (action.exclude_names && action.exclude_names.length > 0) {
              const excluded = new Set(
                action.exclude_names
                  .map((n) => findParticipantByName(state.participants, n)?.id)
                  .filter(Boolean) as string[],
              );
              targetIds = targetIds.filter((id) => !excluded.has(id));
            }
          }

          targetIds = Array.from(new Set(targetIds));
          if (targetIds.length === 0) {
            needs_clarification = true;
            clarification_question = `Who should share "${item.name}"?`;
            break;
          }

          ensureUndoSaved();
          let weightsById: Record<string, number> | undefined;
          if (action.weights) {
            weightsById = {};
            for (const [rawName, val] of Object.entries(action.weights)) {
              const p = findParticipantByName(state.participants, rawName);
              if (p) weightsById[p.id] = val;
            }
          }

          let exactById: Record<string, number> | undefined;
          if (action.exact_amounts) {
            exactById = {};
            for (const [rawName, val] of Object.entries(action.exact_amounts)) {
              const p = findParticipantByName(state.participants, rawName);
              if (p) exactById[p.id] = val;
            }
          }

          const newAlloc: ItemAllocation = {
            item_id: item.id,
            mode: action.mode,
            participant_ids: targetIds,
            weights: weightsById,
            exact_amounts: exactById,
          };

          const idx = state.allocations.findIndex((a) => a.item_id === item.id);
          if (idx >= 0) {
            state.allocations[idx] = newAlloc;
          } else {
            state.allocations.push(newAlloc);
          }

          allocatedCount += 1;
          const names = targetIds
            .map((id) => state.participants.find((p) => p.id === id)?.name ?? id)
            .join(', ');
          summary.push(`${item.name} → ${names} (${action.mode})`);
        }

        if (allocatedCount > 0) {
          focus = resolveAllocationFocus(prevUnallocated, state, false);
        }
        break;
      }

      case 'allocate_remaining_equal': {
        if (!state.receipt || state.receipt.items.length === 0) {
          needs_clarification = true;
          clarification_question = 'Upload a receipt or load the demo first.';
          break;
        }
        if (state.participants.length === 0) {
          needs_clarification = true;
          clarification_question = 'Add participants before splitting items.';
          break;
        }
        let targetIds =
          action.participant_names && action.participant_names.length > 0
            ? (action.participant_names
                .map((n) => findParticipantByName(state.participants, n)?.id)
                .filter(Boolean) as string[])
            : state.participants.map((p) => p.id);

        if (action.exclude_names && action.exclude_names.length > 0) {
          const excluded = new Set(
            action.exclude_names
              .map((n) => findParticipantByName(state.participants, n)?.id)
              .filter(Boolean) as string[],
          );
          targetIds = targetIds.filter((id) => !excluded.has(id));
        }

        targetIds = Array.from(new Set(targetIds));
        if (targetIds.length === 0) {
          needs_clarification = true;
          clarification_question = 'Which participants should split the remaining items?';
          break;
        }

        const prevUnallocated = countUnallocatedItems(state);
        ensureUndoSaved();
        const excludedItemIds = new Set(
          (action.exclude_items ?? [])
            .map((q) => findItemByQuery(state.receipt!.items, q)?.id)
            .filter(Boolean) as string[],
        );
        const allocatedIds = new Set(
          state.allocations.filter((a) => a.participant_ids.length > 0).map((a) => a.item_id),
        );
        const baseItems = state.receipt.items.filter((i) => !excludedItemIds.has(i.id));
        const remaining = action.overwrite_existing
          ? baseItems
          : baseItems.filter((i) => !allocatedIds.has(i.id));
        const targets = remaining.length > 0 ? remaining : baseItems;
        for (const item of targets) {
          const existingIdx = state.allocations.findIndex((a) => a.item_id === item.id);
          const alloc: ItemAllocation = {
            item_id: item.id,
            mode: 'equal',
            participant_ids: [...targetIds],
          };
          if (existingIdx >= 0) state.allocations[existingIdx] = alloc;
          else state.allocations.push(alloc);
        }
        summary.push(
          excludedItemIds.size > 0
            ? `Split ${targets.length} item(s) equally (excluding ${excludedItemIds.size})`
            : remaining.length > 0
              ? `Split ${remaining.length} remaining item(s) equally`
              : `Split all ${targets.length} item(s) equally`,
        );
        focus = resolveAllocationFocus(prevUnallocated, state, excludedItemIds.size === 0);
        break;
      }

      case 'set_payment': {
        if (state.participants.length === 0) {
          needs_clarification = true;
          clarification_question = 'Add participants first so I know who made the payment.';
          break;
        }
        ensureUndoSaved();
        if (action.replace_existing) {
          state.payments = [];
        }
        const recorded: string[] = [];
        for (const pay of action.payments) {
          const p = findParticipantByName(state.participants, pay.name);
          if (!p) {
            needs_clarification = true;
            clarification_question = `I couldn't find "${pay.name}" in the group. Add them first?`;
            continue;
          }
          const existingIdx = state.payments.findIndex((e) => e.participant_id === p.id);
          const entry: PaymentEntry = {
            id: existingIdx >= 0 ? state.payments[existingIdx].id : slugId('pay', p.name),
            participant_id: p.id,
            amount: pay.amount,
            note: pay.note,
          };
          if (existingIdx >= 0) {
            state.payments[existingIdx] = entry;
          } else {
            state.payments.push(entry);
          }
          recorded.push(`${p.name} ${formatMinorINR(toMinorUnits(pay.amount))}`);
        }
        if (recorded.length > 0) {
          summary.push(`Updated payments: ${recorded.join(', ')}`);
          focus = resolvePaymentFocus(state);
        }
        break;
      }

      case 'pay_full_bill': {
        if (!state.receipt) {
          needs_clarification = true;
          clarification_question = 'Add a receipt first so I know the bill total.';
          break;
        }
        const p = findParticipantByName(state.participants, action.name);
        if (!p) {
          needs_clarification = true;
          clarification_question = `I couldn't find "${action.name}" among participants.`;
          break;
        }
        ensureUndoSaved();
        state.payments = [
          {
            id: slugId('pay', p.name),
            participant_id: p.id,
            amount: state.receipt.total,
            note: 'Paid full bill',
          },
        ];
        summary.push(`${p.name} paid the full bill (${formatMinorINR(toMinorUnits(state.receipt.total))})`);
        focus = resolvePaymentFocus(state);
        break;
      }

      case 'split_payment_equal': {
        if (!state.receipt) {
          needs_clarification = true;
          clarification_question = 'Add a receipt first so I know the bill total.';
          break;
        }
        const ids = Array.from(
          new Set(
            action.participant_names
              .map((n) => findParticipantByName(state.participants, n)?.id)
              .filter(Boolean) as string[],
          ),
        );
        if (ids.length === 0) {
          needs_clarification = true;
          clarification_question = 'Which participants should split the payment?';
          break;
        }
        ensureUndoSaved();
        const totalMinor = toMinorUnits(state.receipt.total);
        const parts = splitEqualMinor(totalMinor, ids.length);
        state.payments = ids.map((id, i) => {
          const p = state.participants.find((x) => x.id === id)!;
          return {
            id: slugId('pay', p.name),
            participant_id: id,
            amount: fromMinorUnits(parts[i]),
            note: 'Split payment equally',
          };
        });
        summary.push(
          `Split ${formatMinorINR(totalMinor)} payment across ${ids
            .map((id) => state.participants.find((p) => p.id === id)?.name)
            .join(', ')}`,
        );
        focus = resolvePaymentFocus(state);
        break;
      }

      case 'set_payment_shares': {
        if (!state.receipt) {
          needs_clarification = true;
          clarification_question = 'Add a receipt first so I know the bill total.';
          break;
        }
        if (state.participants.length === 0) {
          needs_clarification = true;
          clarification_question = 'Add participants first so I know who paid.';
          break;
        }

        const totalMinor = toMinorUnits(state.receipt.total);
        const resolvedShares: Array<{ participant: Participant; minor: bigint }> = [];
        const usedIds = new Set<string>();

        // Check if all shares are fractional so we can allocate proportionally to exact paise
        const allFractional = action.shares.every(
          (s) => s.fraction !== undefined && s.amount === undefined,
        );
        const fractionSum = action.shares.reduce((acc, s) => acc + (s.fraction ?? 0), 0);

        let missingName: string | null = null;
        const resolvedParticipants: Participant[] = [];
        for (const s of action.shares) {
          const p = findParticipantByName(state.participants, s.name);
          if (!p) {
            missingName = s.name;
            break;
          }
          resolvedParticipants.push(p);
          usedIds.add(p.id);
        }

        if (missingName) {
          needs_clarification = true;
          clarification_question = `I couldn't find "${missingName}" among participants.`;
          break;
        }

        if (allFractional) {
          const singleUnitFrac =
            action.shares.length === 1 &&
            action.shares[0].fraction !== undefined &&
            action.shares[0].fraction > 0 &&
            Math.abs(1 / action.shares[0].fraction - Math.round(1 / action.shares[0].fraction)) < 1e-5
              ? Math.round(1 / action.shares[0].fraction)
              : null;

          if (singleUnitFrac && singleUnitFrac >= 1) {
            const part = splitEqualMinor(totalMinor, singleUnitFrac)[0];
            resolvedShares.push({ participant: resolvedParticipants[0], minor: part });
          } else {
            const weights = action.shares.map((s) => s.fraction ?? 0);
            const hasRest = Boolean(action.split_rest_among) && fractionSum < 0.999;
            const fullWeights = hasRest ? [...weights, Math.max(0, 1 - fractionSum)] : weights;
            const scaledWeights = fullWeights.map((w) => BigInt(Math.max(0, Math.round(w * 1_000_000))));
            const allocated = allocateProportionalMinor(totalMinor, scaledWeights);
            resolvedParticipants.forEach((p, i) => {
              resolvedShares.push({ participant: p, minor: allocated[i] });
            });
          }
        } else {
          for (let i = 0; i < action.shares.length; i += 1) {
            const s = action.shares[i];
            const p = resolvedParticipants[i];
            let minor = 0n;
            if (s.amount !== undefined) {
              minor = toMinorUnits(s.amount);
            } else if (s.fraction !== undefined) {
              minor = allocateProportionalMinor(
                totalMinor,
                toWeightUnits([s.fraction, Math.max(0, 1 - s.fraction)]),
              )[0];
            }
            resolvedShares.push({ participant: p, minor });
          }
        }

        const assignedMinor = sumMinor(resolvedShares.map((r) => r.minor));
        const restIds: string[] =
          action.split_rest_among === 'others'
            ? state.participants.filter((p) => !usedIds.has(p.id)).map((p) => p.id)
            : Array.isArray(action.split_rest_among)
              ? (action.split_rest_among
                  .map((n) => findParticipantByName(state.participants, n)?.id)
                  .filter(Boolean) as string[])
              : [];

        ensureUndoSaved();
        const nextPayments: PaymentEntry[] = resolvedShares.map((r) => ({
          id: slugId('pay', r.participant.name),
          participant_id: r.participant.id,
          amount: fromMinorUnits(r.minor),
          note: 'Proportional payment',
        }));

        if (restIds.length > 0) {
          const remainingMinor = totalMinor > assignedMinor ? totalMinor - assignedMinor : 0n;
          const restParts = splitEqualMinor(remainingMinor, restIds.length);
          restIds.forEach((id, i) => {
            const p = state.participants.find((x) => x.id === id)!;
            nextPayments.push({
              id: slugId('pay', p.name),
              participant_id: id,
              amount: fromMinorUnits(restParts[i]),
              note: 'Equal split of remainder',
            });
          });
        }

        state.payments = nextPayments;
        summary.push(
          `Updated payments: ${nextPayments
            .map((pay) => {
              const name = state.participants.find((p) => p.id === pay.participant_id)?.name ?? pay.participant_id;
              return `${name} ${formatMinorINR(toMinorUnits(pay.amount))}`;
            })
            .join(', ')}`,
        );
        focus = resolvePaymentFocus(state);
        break;
      }

      case 'set_charge_override': {
        const ids = Array.from(
          new Set(
            action.participant_names
              .map((n) => findParticipantByName(state.participants, n)?.id)
              .filter(Boolean) as string[],
          ),
        );
        if (ids.length === 0) {
          needs_clarification = true;
          clarification_question = `Who should cover the ${action.charge_type.replace('_', ' ')}?`;
          break;
        }
        ensureUndoSaved();
        state.charge_overrides = state.charge_overrides.filter(
          (o) => o.type !== action.charge_type,
        );
        state.charge_overrides.push({
          type: action.charge_type,
          participant_ids: ids,
        });
        const label = action.charge_type.replace('_', ' ');
        const names = ids
          .map((id) => state.participants.find((p) => p.id === id)?.name)
          .join(', ');
        summary.push(`Assigned ${label} to ${names}`);
        focus = 'allocations';
        break;
      }

      case 'update_receipt_field': {
        if (!state.receipt) {
          needs_clarification = true;
          clarification_question = 'Add or scan a receipt first.';
          break;
        }
        ensureUndoSaved();
        if (action.field === 'restaurant' && typeof action.value === 'string') {
          state.receipt.restaurant = action.value.trim();
          state.title = state.receipt.restaurant;
          state.receipt.uncertain_fields = state.receipt.uncertain_fields.filter(
            (f) => f !== 'restaurant',
          );
          summary.push(`Renamed restaurant to ${state.receipt.restaurant}`);
        } else if (typeof action.value === 'number' && action.field !== 'restaurant') {
          state.receipt[action.field] = action.value;
          state.receipt.uncertain_fields = state.receipt.uncertain_fields.filter(
            (f) => f !== action.field,
          );
          if (action.field === 'total') {
            state.receipt.total = action.value;
            summary.push(
              `Updated total to ${formatMinorINR(toMinorUnits(action.value))}`,
            );
          } else {
            const itemsMinor = sumMinor(state.receipt.items.map((i) => toMinorUnits(i.total_price)));
            const baseMinor =
              action.field === 'subtotal' ? toMinorUnits(action.value) : itemsMinor;
            const totalMinor =
              baseMinor +
              toMinorUnits(state.receipt.tax) +
              toMinorUnits(state.receipt.service_charge) -
              toMinorUnits(state.receipt.discount);
            state.receipt.total = fromMinorUnits(totalMinor > 0n ? totalMinor : 0n);
            state.receipt.uncertain_fields = state.receipt.uncertain_fields.filter(
              (f) => f !== 'total',
            );
            summary.push(
              `Updated ${action.field.replace('_', ' ')} to ${formatMinorINR(toMinorUnits(action.value))}`,
            );
          }
        }
        focus = 'receipt';
        break;
      }

      case 'update_item_price': {
        if (!state.receipt) {
          needs_clarification = true;
          clarification_question = 'Add or scan a receipt first.';
          break;
        }
        const item = findItemByQuery(state.receipt.items, action.item_query);
        if (!item) {
          needs_clarification = true;
          clarification_question = `Could not find item "${action.item_query}".`;
          break;
        }
        ensureUndoSaved();
        item.total_price = action.total_price;
        item.uncertain = undefined;
        item.unit_price = item.quantity > 0 ? fromMinorUnits(toMinorUnits(action.total_price) / BigInt(Math.max(1, Math.round(item.quantity)))) : action.total_price;
        const itemsMinor = sumMinor(state.receipt.items.map((i) => toMinorUnits(i.total_price)));
        state.receipt.subtotal = fromMinorUnits(itemsMinor);
        const totalMinor =
          itemsMinor +
          toMinorUnits(state.receipt.tax) +
          toMinorUnits(state.receipt.service_charge) -
          toMinorUnits(state.receipt.discount);
        state.receipt.total = fromMinorUnits(totalMinor > 0n ? totalMinor : 0n);
        state.receipt.uncertain_fields = state.receipt.uncertain_fields.filter(
          (f) => f !== 'subtotal' && f !== 'total',
        );
        summary.push(
          `Updated ${item.name} to ${formatMinorINR(toMinorUnits(action.total_price))}`,
        );
        focus = 'receipt';
        break;
      }

      case 'show_settlement': {
        focus = 'settlement';
        state.highlighted_participant_id = null;
        break;
      }

      case 'show_participant': {
        const p = findParticipantByName(state.participants, action.name);
        if (p) {
          state.highlighted_participant_id = p.id;
          focus = 'allocations';
          summary.push(`Showing ${p.name}'s breakdown`);
        } else {
          needs_clarification = true;
          clarification_question = `I couldn't find "${action.name}" in the current expense.`;
        }
        break;
      }

      case 'show_view': {
        focus = action.view;
        break;
      }

      case 'clarify': {
        needs_clarification = true;
        clarification_question = action.question;
        break;
      }
    }
  }

  state.focus = focus;
  state.updated_at = new Date().toISOString();

  return {
    expense: state,
    summary,
    focus,
    needs_clarification,
    clarification_question,
  };
}
