import type { ExpenseState } from '../src/shared/types.ts';

export const DEMO_RECEIPT_IMAGE_URL = '/src/assets/images/cafe_central_receipt_1797700213651.jpg';

export function createEmptyExpense(id?: string): ExpenseState {
  const now = new Date().toISOString();
  return {
    id: id ?? `exp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: 'Untitled Expense',
    focus: 'overview',
    highlighted_participant_id: null,
    receipt: null,
    participants: [],
    allocations: [],
    payments: [],
    charge_overrides: [],
    undo_stack: [],
    created_at: now,
    updated_at: now,
    messages: [
      {
        id: `msg_welcome_${Date.now()}`,
        role: 'assistant',
        text: "Hey! Let's settle your bill. Drop a receipt or tell me what happened.",
        timestamp: now,
        engine: 'deterministic',
      },
    ],
  };
}

/**
 * Preloaded Cafe Central demo matching every exact figure from the specification:
 * - Pizza: ₹600 (everyone: Rahul, Priya, Arjun, Neha -> ₹150 each)
 * - Burger: ₹300 (Rahul, Arjun -> ₹150 each)
 * - Coffee: ₹200 (Priya, Neha -> ₹100 each)
 * - Dessert: ₹400 (everyone -> ₹100 each)
 * - Tax: ₹150 (proportional -> Rahul ₹40, Priya ₹35, Arjun ₹40, Neha ₹35)
 * - Total: ₹1650
 * - Payments: Rahul ₹1200, Arjun ₹450
 * - Balances: Rahul +₹760, Arjun +₹10, Priya -₹385, Neha -₹385
 * - Settlement: Priya -> Rahul ₹385, Neha -> Rahul ₹375, Neha -> Arjun ₹10
 */
export function createDemoExpense(id?: string): ExpenseState {
  const now = new Date().toISOString();
  return {
    id: id ?? `exp_demo_${Date.now()}`,
    title: 'Cafe Central',
    focus: 'settlement',
    highlighted_participant_id: null,
    receipt: {
      restaurant: 'Cafe Central',
      date: '26 Oct 2023 · 19:45',
      items: [
        {
          id: 'item_pizza',
          name: 'Pizza (M)',
          quantity: 1,
          unit_price: 600,
          total_price: 600,
        },
        {
          id: 'item_burger',
          name: 'Burger (Classic)',
          quantity: 1,
          unit_price: 300,
          total_price: 300,
        },
        {
          id: 'item_coffee',
          name: 'Coffee (Cappuccino)',
          quantity: 1,
          unit_price: 200,
          total_price: 200,
        },
        {
          id: 'item_dessert',
          name: 'Dessert (Cheesecake)',
          quantity: 1,
          unit_price: 400,
          total_price: 400,
        },
      ],
      subtotal: 1500,
      tax: 150,
      service_charge: 0,
      discount: 0,
      total: 1650,
      currency: 'INR',
      uncertain_fields: [],
      source: 'demo',
      image_url: DEMO_RECEIPT_IMAGE_URL,
    },
    participants: [
      { id: 'p_rahul', name: 'Rahul', color_index: 0, is_me: true },
      { id: 'p_priya', name: 'Priya', color_index: 1 },
      { id: 'p_arjun', name: 'Arjun', color_index: 2 },
      { id: 'p_neha', name: 'Neha', color_index: 3 },
    ],
    allocations: [
      {
        item_id: 'item_pizza',
        mode: 'equal',
        participant_ids: ['p_rahul', 'p_priya', 'p_arjun', 'p_neha'],
      },
      {
        item_id: 'item_burger',
        mode: 'equal',
        participant_ids: ['p_rahul', 'p_arjun'],
      },
      {
        item_id: 'item_coffee',
        mode: 'equal',
        participant_ids: ['p_priya', 'p_neha'],
      },
      {
        item_id: 'item_dessert',
        mode: 'equal',
        participant_ids: ['p_rahul', 'p_priya', 'p_arjun', 'p_neha'],
      },
    ],
    payments: [
      { id: 'pay_rahul', participant_id: 'p_rahul', amount: 1200, note: 'Paid via UPI' },
      { id: 'pay_arjun', participant_id: 'p_arjun', amount: 450, note: 'Paid cash balance' },
    ],
    charge_overrides: [],
    undo_stack: [],
    created_at: now,
    updated_at: now,
    messages: [
      {
        id: `msg_demo_1`,
        role: 'assistant',
        text: "Loaded Cafe Central (₹1,650 total across 4 items). Rahul, Priya, Arjun, and Neha are added, items are allocated, and payments are reconciled (Rahul ₹1,200 + Arjun ₹450). Try changing anything—like \"Actually Arjun paid 500\" or \"Neha didn't eat dessert\".",
        timestamp: now,
        focus: 'settlement',
        engine: 'deterministic',
        action_summary: [
          'Loaded Cafe Central receipt (₹1,650)',
          'Added Rahul, Priya, Arjun, Neha',
          'Allocated 4 items across diners',
          'Recorded payments: Rahul ₹1,200, Arjun ₹450',
        ],
      },
    ],
  };
}
