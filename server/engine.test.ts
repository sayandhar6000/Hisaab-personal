import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoExpense, createEmptyExpense } from './demo.ts';
import { applyActions, calculateExpense, optimizeSettlement } from './engine.ts';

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
