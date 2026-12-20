import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoExpense, createEmptyExpense } from './demo.ts';
import {
  clearLedgerData,
  computeLongTermBalances,
  deleteHistoryEntry,
  getLedgerSnapshot,
  getStoredExpense,
  recordExpenseToLedger,
  resetDbForTests,
  saveStoredExpense,
  settleLongTermPair,
  upsertUsersFromParticipants,
} from './db.ts';
import { applyActions, calculateExpense, optimizeSettlement } from './engine.ts';
import { parseCommandLocally } from './gemini.ts';

test('1. Demo scenario exact verification (Cafe Central ₹1650)', () => {
  const demo = createDemoExpense();
  const calc = calculateExpense(demo);
  const settlement = optimizeSettlement(calc);

  assert.equal(calc.bill_total, 1650);
  assert.equal(calc.subtotal, 1500);
  assert.equal(calc.tax, 150);
  assert.equal(calc.is_ready_to_settle, true);
  assert.equal(calc.shares_reconciled, true);
  assert.equal(calc.payments_reconciled, true);

  const byName = Object.fromEntries(calc.shares.map((s) => [s.name, s]));

  // Pre-tax shares
  assert.equal(byName.Rahul.pre_tax_share, 400);
  assert.equal(byName.Priya.pre_tax_share, 350);
  assert.equal(byName.Arjun.pre_tax_share, 400);
  assert.equal(byName.Neha.pre_tax_share, 350);

  // Proportional tax shares
  assert.equal(byName.Rahul.tax_share, 40);
  assert.equal(byName.Priya.tax_share, 35);
  assert.equal(byName.Arjun.tax_share, 40);
  assert.equal(byName.Neha.tax_share, 35);

  // Final shares
  assert.equal(byName.Rahul.final_share, 440);
  assert.equal(byName.Priya.final_share, 385);
  assert.equal(byName.Arjun.final_share, 440);
  assert.equal(byName.Neha.final_share, 385);

  // Net balances
  assert.equal(byName.Rahul.net_balance, 760);
  assert.equal(byName.Arjun.net_balance, 10);
  assert.equal(byName.Priya.net_balance, -385);
  assert.equal(byName.Neha.net_balance, -385);

  // Greedy settlement
  assert.equal(settlement.transfer_count, 3);
  assert.equal(settlement.all_settled, true);
  assert.deepEqual(
    settlement.transfers.map((t) => `${t.from_name}->${t.to_name}:${t.amount}`),
    ['Neha->Rahul:385', 'Priya->Rahul:375', 'Priya->Arjun:10'],
  );

  for (const b of settlement.participant_final_balances) {
    assert.equal(b.post_settlement_balance, 0);
  }
});

test('2. Equal splitting with rounding residual allocation', () => {
  const exp = createEmptyExpense();
  exp.receipt = {
    restaurant: 'Tea Stall',
    items: [{ id: 'i1', name: 'Chai Round', quantity: 1, unit_price: 100, total_price: 100 }],
    subtotal: 100,
    tax: 0,
    service_charge: 0,
    discount: 0,
    total: 100,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  exp.participants = [
    { id: 'p1', name: 'A', color_index: 0 },
    { id: 'p2', name: 'B', color_index: 1 },
    { id: 'p3', name: 'C', color_index: 2 },
  ];
  exp.allocations = [{ item_id: 'i1', mode: 'equal', participant_ids: ['p1', 'p2', 'p3'] }];
  exp.payments = [{ id: 'pay1', participant_id: 'p1', amount: 100 }];

  const calc = calculateExpense(exp);
  assert.equal(calc.total_allocated, 100);
  assert.equal(calc.shares[0].final_share, 33.34);
  assert.equal(calc.shares[1].final_share, 33.33);
  assert.equal(calc.shares[2].final_share, 33.33);
  assert.equal(calc.is_ready_to_settle, true);
});

test('3. Unequal quantity/weighted allocation', () => {
  const exp = createEmptyExpense();
  exp.receipt = {
    restaurant: 'Roastery',
    items: [{ id: 'i1', name: 'Coffee', quantity: 3, unit_price: 100, total_price: 300 }],
    subtotal: 300,
    tax: 0,
    service_charge: 0,
    discount: 0,
    total: 300,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  exp.participants = [
    { id: 'p1', name: 'Priya', color_index: 0 },
    { id: 'p2', name: 'Rahul', color_index: 1 },
  ];
  exp.allocations = [
    {
      item_id: 'i1',
      mode: 'quantity',
      participant_ids: ['p1', 'p2'],
      weights: { p1: 2, p2: 1 },
    },
  ];
  exp.payments = [{ id: 'pay1', participant_id: 'p2', amount: 300 }];

  const calc = calculateExpense(exp);
  assert.equal(calc.shares[0].final_share, 200);
  assert.equal(calc.shares[1].final_share, 100);
  assert.equal(calc.shares[0].net_balance, -200);
  assert.equal(calc.shares[1].net_balance, 200);
});

test('4. Shared items across subset of participants', () => {
  const demo = createDemoExpense();
  const res = applyActions(demo, [
    {
      type: 'allocate_item',
      item_query: 'Dessert',
      mode: 'equal',
      participant_names: [],
      exclude_names: ['Neha'],
    },
  ]);
  const calc = calculateExpense(res.expense);
  // Dessert 400 split 3 ways: 133.34, 133.33, 133.33
  assert.equal(calc.shares_reconciled, true);
  assert.equal(calc.total_allocated, 1650);
  const neha = calc.shares.find((s) => s.name === 'Neha')!;
  assert.equal(neha.pre_tax_share, 250); // Pizza 150 + Coffee 100 (excluded from Dessert)
});

test('5. Multiple payers and payment corrections', () => {
  const demo = createDemoExpense();
  const res = applyActions(demo, [
    {
      type: 'set_payment',
      payments: [
        { name: 'Rahul', amount: 1150 },
        { name: 'Arjun', amount: 500 },
      ],
      replace_existing: false,
    },
  ]);
  const calc = calculateExpense(res.expense);
  assert.equal(calc.payments_reconciled, true);
  const rahul = calc.shares.find((s) => s.name === 'Rahul')!;
  const arjun = calc.shares.find((s) => s.name === 'Arjun')!;
  assert.equal(rahul.net_balance, 710);
  assert.equal(arjun.net_balance, 60);

  // Undo reverts back to Rahul 1200 / Arjun 450
  const undone = applyActions(res.expense, [{ type: 'undo_last' }]);
  const calcUndone = calculateExpense(undone.expense);
  assert.equal(calcUndone.shares.find((s) => s.name === 'Rahul')!.net_balance, 760);
});

test('6. Tax & service charge override distribution', () => {
  const exp = createEmptyExpense();
  exp.receipt = {
    restaurant: 'Bistro',
    items: [{ id: 'i1', name: 'Dinner', quantity: 1, unit_price: 1000, total_price: 1000 }],
    subtotal: 1000,
    tax: 100,
    service_charge: 50,
    discount: 0,
    total: 1150,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  exp.participants = [
    { id: 'p1', name: 'Priya', color_index: 0 },
    { id: 'p2', name: 'Rahul', color_index: 1 },
  ];
  exp.allocations = [{ item_id: 'i1', mode: 'equal', participant_ids: ['p1', 'p2'] }];
  exp.charge_overrides = [{ type: 'service_charge', participant_ids: ['p1'] }];
  exp.payments = [{ id: 'pay1', participant_id: 'p1', amount: 1150 }];

  const calc = calculateExpense(exp);
  assert.equal(calc.shares[0].service_charge_share, 50);
  assert.equal(calc.shares[1].service_charge_share, 0);
  assert.equal(calc.shares[0].final_share, 600);
  assert.equal(calc.shares[1].final_share, 550);
  assert.equal(calc.total_allocated, 1150);
});

test('7. Discount proportional distribution', () => {
  const exp = createEmptyExpense();
  exp.receipt = {
    restaurant: 'Diner',
    items: [
      { id: 'i1', name: 'Steak', quantity: 1, unit_price: 800, total_price: 800 },
      { id: 'i2', name: 'Salad', quantity: 1, unit_price: 200, total_price: 200 },
    ],
    subtotal: 1000,
    tax: 0,
    service_charge: 0,
    discount: 100,
    total: 900,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  exp.participants = [
    { id: 'p1', name: 'A', color_index: 0 },
    { id: 'p2', name: 'B', color_index: 1 },
  ];
  exp.allocations = [
    { item_id: 'i1', mode: 'equal', participant_ids: ['p1'] },
    { item_id: 'i2', mode: 'equal', participant_ids: ['p2'] },
  ];
  exp.payments = [{ id: 'pay1', participant_id: 'p1', amount: 900 }];

  const calc = calculateExpense(exp);
  assert.equal(calc.shares[0].discount_share, 80);
  assert.equal(calc.shares[1].discount_share, 20);
  assert.equal(calc.shares[0].final_share, 720);
  assert.equal(calc.shares[1].final_share, 180);
  assert.equal(calc.total_allocated, 900);
});

test('8. Rounding residual with tax and odd weights', () => {
  const exp = createEmptyExpense();
  exp.receipt = {
    restaurant: 'Cafe',
    items: [{ id: 'i1', name: 'Platter', quantity: 1, unit_price: 100, total_price: 100 }],
    subtotal: 100,
    tax: 10.01,
    service_charge: 0,
    discount: 0,
    total: 110.01,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  exp.participants = [
    { id: 'p1', name: 'A', color_index: 0 },
    { id: 'p2', name: 'B', color_index: 1 },
    { id: 'p3', name: 'C', color_index: 2 },
  ];
  exp.allocations = [{ item_id: 'i1', mode: 'equal', participant_ids: ['p1', 'p2', 'p3'] }];
  exp.payments = [{ id: 'pay1', participant_id: 'p1', amount: 110.01 }];

  const calc = calculateExpense(exp);
  assert.equal(calc.total_allocated, 110.01);
  assert.equal(calc.shares_reconciled, true);
  assert.equal(calc.is_ready_to_settle, true);
});

test('9. Zero-balance participant excluded from transfers', () => {
  const exp = createEmptyExpense();
  exp.receipt = {
    restaurant: 'Lunch',
    items: [{ id: 'i1', name: 'Meals', quantity: 1, unit_price: 900, total_price: 900 }],
    subtotal: 900,
    tax: 0,
    service_charge: 0,
    discount: 0,
    total: 900,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  exp.participants = [
    { id: 'p1', name: 'A', color_index: 0 },
    { id: 'p2', name: 'B', color_index: 1 },
    { id: 'p3', name: 'C', color_index: 2 },
  ];
  exp.allocations = [{ item_id: 'i1', mode: 'equal', participant_ids: ['p1', 'p2', 'p3'] }];
  exp.payments = [
    { id: 'pay1', participant_id: 'p1', amount: 600 },
    { id: 'pay2', participant_id: 'p2', amount: 300 },
  ];

  const calc = calculateExpense(exp);
  const settlement = optimizeSettlement(calc);
  assert.equal(settlement.transfer_count, 1);
  assert.equal(settlement.transfers[0].from_name, 'C');
  assert.equal(settlement.transfers[0].to_name, 'A');
  assert.equal(settlement.transfers[0].amount, 300);
});

test('10. Invalid / unallocated items block settlement', () => {
  const demo = createDemoExpense();
  demo.allocations = demo.allocations.slice(0, 2); // leave coffee & dessert unallocated
  const calc = calculateExpense(demo);
  assert.equal(calc.is_ready_to_settle, false);
  assert.equal(calc.unallocated_item_ids.length, 2);
});

test('11. Mismatched payments detected with exact discrepancy', () => {
  const demo = createDemoExpense();
  demo.payments = [{ id: 'pay1', participant_id: 'p_rahul', amount: 1000 }];
  const calc = calculateExpense(demo);
  assert.equal(calc.payments_reconciled, false);
  assert.equal(calc.payment_discrepancy, -650);
  assert.equal(calc.is_ready_to_settle, false);
});

test('12. Duplicate participant names prevented by action engine', () => {
  const exp = createEmptyExpense();
  const res = applyActions(exp, [
    { type: 'add_participants', names: ['Rahul', 'rahul', 'Priya'] },
  ]);
  assert.equal(res.expense.participants.length, 2);
});

test('13. Scenario A & D – Automatic focus progression from participants -> allocations -> payments -> settlement', () => {
  let exp = createEmptyExpense();
  exp.receipt = {
    restaurant: 'Cafe Central',
    items: [
      { id: 'i1', name: 'Pizza', quantity: 1, unit_price: 600, total_price: 600 },
      { id: 'i2', name: 'Burger', quantity: 1, unit_price: 300, total_price: 300 },
    ],
    subtotal: 900,
    tax: 100,
    service_charge: 0,
    discount: 0,
    total: 1000,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  exp.focus = 'participants';

  // Adding participants with receipt loaded -> focuses allocations
  const step1 = applyActions(exp, [
    { type: 'add_participants', names: ['Rahul', 'Priya', 'Arjun'] },
  ]);
  assert.equal(step1.focus, 'allocations');
  assert.equal(step1.expense.participants.length, 3);
  exp = step1.expense;

  // Allocating first item leaves 1 unallocated -> stays on allocations
  const step2 = applyActions(exp, [
    {
      type: 'allocate_item',
      item_query: 'Pizza',
      mode: 'equal',
      participant_names: [],
      all_participants: true,
    },
  ]);
  assert.equal(step2.focus, 'allocations');
  exp = step2.expense;

  // Allocating last item -> automatically focuses payments
  const step3 = applyActions(exp, [
    {
      type: 'allocate_item',
      item_query: 'Burger',
      mode: 'equal',
      participant_names: ['Rahul', 'Arjun'],
    },
  ]);
  assert.equal(step3.focus, 'payments');
  exp = step3.expense;

  // Partial payment (not reconciled) -> stays on payments
  const step4 = applyActions(exp, [
    {
      type: 'set_payment',
      payments: [{ name: 'Arjun', amount: 400 }],
      replace_existing: false,
    },
  ]);
  assert.equal(step4.focus, 'payments');
  exp = step4.expense;

  // Remaining payment reconciles -> automatically focuses settlement
  const step5 = applyActions(exp, [
    {
      type: 'set_payment',
      payments: [{ name: 'Rahul', amount: 600 }],
      replace_existing: false,
    },
  ]);
  assert.equal(step5.focus, 'settlement');
  const calc = calculateExpense(step5.expense);
  assert.equal(calc.is_ready_to_settle, true);
  const settlement = optimizeSettlement(calc);
  assert.equal(settlement.all_settled, true);
});

test('14. Scenario B – Conversational payment commands parsed locally', () => {
  const demo = createDemoExpense();

  const p1 = parseCommandLocally('Arjun paid 900.', demo);
  assert.equal(p1.actions[0].type, 'set_payment');
  const r1 = applyActions(demo, p1.actions);
  assert.equal(r1.expense.payments.find((p) => p.participant_id === 'p_arjun')?.amount, 900);
  assert.equal(r1.focus, 'payments'); // Overpaid -> stays on payments

  const p2 = parseCommandLocally('Actually Priya paid 500.', demo);
  assert.equal(p2.actions[0].type, 'set_payment');

  const p3 = parseCommandLocally('Split the payment equally between Rahul and Arjun.', demo);
  assert.equal(p3.actions[0].type, 'split_payment_equal');
  const r3 = applyActions(demo, p3.actions);
  assert.equal(r3.focus, 'settlement'); // Reconciled!
  assert.equal(r3.expense.payments.reduce((acc, p) => acc + p.amount, 0), 1650);

  const p4 = parseCommandLocally('Only Neha paid the entire bill.', demo);
  assert.equal(p4.actions[0].type, 'pay_full_bill');
  const r4 = applyActions(demo, p4.actions);
  assert.equal(r4.expense.payments.length, 1);
  assert.equal(r4.expense.payments[0].participant_id, 'p_neha');
  assert.equal(r4.expense.payments[0].amount, 1650);
  assert.equal(r4.focus, 'settlement');
});

test('15. Scenario C – Conversational receipt corrections recalculate total deterministically', () => {
  const demo = createDemoExpense();

  const taxCmd = parseCommandLocally('Actually tax is 90.', demo);
  assert.equal(taxCmd.actions[0].type, 'update_receipt_field');
  const afterTax = applyActions(demo, taxCmd.actions);
  assert.equal(afterTax.expense.receipt?.tax, 90);
  assert.equal(afterTax.expense.receipt?.total, 1590);
  assert.equal(afterTax.focus, 'receipt');

  const burgerCmd = parseCommandLocally('Burger is 350.', afterTax.expense);
  assert.equal(burgerCmd.actions[0].type, 'update_item_price');
  const afterBurger = applyActions(afterTax.expense, burgerCmd.actions);
  assert.equal(afterBurger.expense.receipt?.items.find((i) => i.id === 'item_burger')?.total_price, 350);
  assert.equal(afterBurger.expense.receipt?.subtotal, 1550);
  assert.equal(afterBurger.expense.receipt?.total, 1640);

  const svcCmd = parseCommandLocally('Service charge is 50.', afterBurger.expense);
  assert.equal(svcCmd.actions[0].type, 'update_receipt_field');
  const afterSvc = applyActions(afterBurger.expense, svcCmd.actions);
  assert.equal(afterSvc.expense.receipt?.service_charge, 50);
  assert.equal(afterSvc.expense.receipt?.total, 1690);

  const renameCmd = parseCommandLocally('Change restaurant name to Bistro Nine.', afterSvc.expense);
  assert.equal(renameCmd.actions[0].type, 'update_receipt_field');
  const afterRename = applyActions(afterSvc.expense, renameCmd.actions);
  assert.equal(afterRename.expense.receipt?.restaurant, 'Bistro Nine');
  assert.equal(afterRename.expense.title, 'Bistro Nine');

  // Remove discount
  afterRename.expense.receipt!.discount = 100;
  afterRename.expense.receipt!.total = 1590;
  const rmDiscCmd = parseCommandLocally('Remove the discount.', afterRename.expense);
  assert.equal(rmDiscCmd.actions[0].type, 'update_receipt_field');
  const afterRmDisc = applyActions(afterRename.expense, rmDiscCmd.actions);
  assert.equal(afterRmDisc.expense.receipt?.discount, 0);
  assert.equal(afterRmDisc.expense.receipt?.total, 1690);
});

test('16. Voice-style natural participant command strips trailing clause cleanly', () => {
  const exp = createEmptyExpense();
  const cmd = parseCommandLocally('Add Rahul and Priya, and I will split the bill with them.', exp);
  assert.equal(cmd.actions[0].type, 'add_participants');
  const res = applyActions(exp, cmd.actions);
  assert.deepEqual(
    res.expense.participants.map((p) => p.name),
    ['Rahul', 'Priya', 'You'],
  );

  const cmd2 = parseCommandLocally('Add Arjun, Neha and me.', createEmptyExpense());
  const res2 = applyActions(createEmptyExpense(), cmd2.actions);
  assert.deepEqual(
    res2.expense.participants.map((p) => p.name),
    ['Arjun', 'Neha', 'You'],
  );
});

test('17. SQLite database persists users, multi-bill history, long-term who-owes-who, and clearing', () => {
  resetDbForTests(':memory:');

  // 1. Expense persistence & user deduplication
  const demo = createDemoExpense('exp_db_1');
  saveStoredExpense(demo);
  const loaded = getStoredExpense('exp_db_1');
  assert.equal(loaded?.title, 'Cafe Central');

  upsertUsersFromParticipants(demo.participants);
  upsertUsersFromParticipants([{ id: 'dup', name: 'rahul', color_index: 2 }]);
  let snap = getLedgerSnapshot();
  assert.equal(snap.users.length, 4);

  // 2. Record first bill
  const calc1 = calculateExpense(demo);
  const settle1 = optimizeSettlement(calc1);
  const hist1 = recordExpenseToLedger(demo, calc1, settle1);
  assert.equal(hist1.bill_total, 1650);

  // 3. Record second bill where Rahul owes Priya ₹75
  const bill2 = createEmptyExpense('exp_db_2');
  bill2.title = 'Coffee Run';
  bill2.receipt = {
    restaurant: 'Coffee Run',
    items: [{ id: 'i1', name: 'Latte', quantity: 1, unit_price: 150, total_price: 150 }],
    subtotal: 150,
    tax: 0,
    service_charge: 0,
    discount: 0,
    total: 150,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  bill2.participants = [
    { id: 'p_r', name: 'Rahul', color_index: 0 },
    { id: 'p_p', name: 'Priya', color_index: 1 },
  ];
  bill2.allocations = [{ item_id: 'i1', mode: 'equal', participant_ids: ['p_r', 'p_p'] }];
  bill2.payments = [{ id: 'pay_p', participant_id: 'p_p', amount: 150 }];

  const calc2 = calculateExpense(bill2);
  const settle2 = optimizeSettlement(calc2);
  recordExpenseToLedger(bill2, calc2, settle2);

  // Simplified long-term balance: Priya -> Rahul netted from 375 - 75 = 300
  const debts = computeLongTermBalances();
  const priyaToRahul = debts.find((d) => d.from_name === 'Priya' && d.to_name === 'Rahul');
  assert.equal(priyaToRahul?.amount, 300);

  // 4. Mark pair settled -> removes that debt & records settlement in history
  settleLongTermPair({
    from_user_id: priyaToRahul!.from_user_id,
    to_user_id: priyaToRahul!.to_user_id,
    currency: 'INR',
    amount: priyaToRahul!.amount,
  });
  const afterSettle = computeLongTermBalances();
  assert.equal(
    afterSettle.find((d) => d.from_name === 'Priya' && d.to_name === 'Rahul'),
    undefined,
  );

  snap = getLedgerSnapshot();
  assert.equal(snap.history.length, 3); // 2 bills + 1 settlement

  // 5. Delete a single history entry
  assert.equal(deleteHistoryEntry(hist1.id), true);
  assert.equal(getLedgerSnapshot().history.length, 2);

  // 6. Clear balances, history, and all stored data
  clearLedgerData('balances');
  assert.equal(computeLongTermBalances().length, 0);
  assert.equal(getLedgerSnapshot().history.length, 2);

  clearLedgerData('history');
  assert.equal(getLedgerSnapshot().history.length, 0);
  assert.equal(getLedgerSnapshot().users.length, 4);

  clearLedgerData('all');
  snap = getLedgerSnapshot();
  assert.equal(snap.users.length, 0);
  assert.equal(snap.history.length, 0);
  assert.equal(snap.balances.length, 0);
});

test('18. Natural multi-item, item-number, and exclusion chat commands', () => {
  const exp = createEmptyExpense();
  exp.receipt = {
    restaurant: 'Test Cafe',
    items: Array.from({ length: 8 }, (_, idx) => ({
      id: `i_${idx + 1}`,
      name: `Dish ${idx + 1}`,
      quantity: 1,
      unit_price: 100,
      total_price: 100,
    })),
    subtotal: 800,
    tax: 0,
    service_charge: 0,
    discount: 0,
    total: 800,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  exp.participants = [
    { id: 'p_s', name: 'Sayan', color_index: 0 },
    { id: 'p_a', name: 'Anirban', color_index: 1 },
    { id: 'p_r', name: 'Riya', color_index: 2 },
  ];

  // "sayan eats first 3"
  const c1 = parseCommandLocally('sayan eats first 3', exp);
  const r1 = applyActions(exp, c1.actions);
  for (const id of ['i_1', 'i_2', 'i_3']) {
    assert.deepEqual(r1.expense.allocations.find((a) => a.item_id === id)?.participant_ids, ['p_s']);
  }

  // "everything is shared except item 7"
  const c2 = parseCommandLocally('everything is shared except item 7', r1.expense);
  const r2 = applyActions(r1.expense, c2.actions);
  assert.equal(r2.expense.allocations.find((a) => a.item_id === 'i_7'), undefined);
  assert.equal(r2.expense.allocations.find((a) => a.item_id === 'i_8')?.participant_ids.length, 3);

  // "anirban does not eat item 8"
  const c3 = parseCommandLocally('anirban does not eat item 8', r2.expense);
  const r3 = applyActions(r2.expense, c3.actions);
  assert.deepEqual(r3.expense.allocations.find((a) => a.item_id === 'i_8')?.participant_ids, ['p_s', 'p_r']);

  // "item 7 shared between Sayan and Anirban"
  const c4 = parseCommandLocally('item 7 shared between Sayan and Anirban', r3.expense);
  const r4 = applyActions(r3.expense, c4.actions);
  assert.deepEqual(r4.expense.allocations.find((a) => a.item_id === 'i_7')?.participant_ids, ['p_s', 'p_a']);
  assert.equal(r4.focus, 'payments');
});

test('19. Fractional, full, and remainder payment schema & parser', () => {
  const exp = createEmptyExpense();
  exp.receipt = {
    restaurant: 'Test Cafe',
    items: [{ id: 'i_1', name: 'Dinner', quantity: 1, unit_price: 900, total_price: 900 }],
    subtotal: 900,
    tax: 0,
    service_charge: 0,
    discount: 0,
    total: 900,
    currency: 'INR',
    uncertain_fields: [],
    source: 'manual',
  };
  exp.participants = [
    { id: 'p_s', name: 'Sayan', color_index: 0 },
    { id: 'p_a', name: 'Anirban', color_index: 1 },
    { id: 'p_r', name: 'Riya', color_index: 2 },
  ];
  exp.allocations = [{ item_id: 'i_1', mode: 'equal', participant_ids: ['p_s', 'p_a', 'p_r'] }];

  // "sayan pays half anirban half"
  const p1 = parseCommandLocally('sayan pays half anirban half', exp);
  const r1 = applyActions(exp, p1.actions);
  assert.equal(r1.expense.payments.find((p) => p.participant_id === 'p_s')?.amount, 450);
  assert.equal(r1.expense.payments.find((p) => p.participant_id === 'p_a')?.amount, 450);
  assert.equal(r1.focus, 'settlement');

  // "sayan paid full"
  const p2 = parseCommandLocally('sayan paid full', exp);
  const r2 = applyActions(exp, p2.actions);
  assert.equal(r2.expense.payments.length, 1);
  assert.equal(r2.expense.payments[0].amount, 900);
  assert.equal(r2.focus, 'settlement');

  // "sayan pays one third, rest equally split among all others"
  const p3 = parseCommandLocally('sayan pays one third, rest equally split among all others', exp);
  const r3 = applyActions(exp, p3.actions);
  assert.equal(r3.expense.payments.find((p) => p.participant_id === 'p_s')?.amount, 300);
  assert.equal(r3.expense.payments.find((p) => p.participant_id === 'p_a')?.amount, 300);
  assert.equal(r3.expense.payments.find((p) => p.participant_id === 'p_r')?.amount, 300);
  assert.equal(r3.focus, 'settlement');
});
