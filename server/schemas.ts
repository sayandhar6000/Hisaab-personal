import { z } from 'zod';

export const CurrencySchema = z.enum(['INR', 'USD', 'EUR', 'GBP']).default('INR');

export const ReceiptItemSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(160),
  quantity: z.number().finite().positive().max(1000),
  unit_price: z.number().finite().min(0).max(10_000_000),
  total_price: z.number().finite().min(0).max(10_000_000),
  uncertain: z.boolean().optional(),
});

export const ReceiptDataSchema = z.object({
  restaurant: z.string().min(1).max(160),
  date: z.string().max(80).optional(),
  items: z.array(ReceiptItemSchema).max(200),
  subtotal: z.number().finite().min(0).max(10_000_000),
  tax: z.number().finite().min(0).max(10_000_000),
  service_charge: z.number().finite().min(0).max(10_000_000),
  discount: z.number().finite().min(0).max(10_000_000),
  total: z.number().finite().min(0).max(10_000_000),
  currency: CurrencySchema,
  uncertain_fields: z.array(z.string()).default([]),
  source: z.enum(['gemini', 'demo', 'manual']),
  image_url: z.string().max(2_000_000).optional(),
  notes: z.string().max(500).optional(),
});

export const ParticipantSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(80),
  color_index: z.number().int().min(0).max(12),
  is_me: z.boolean().optional(),
});

export const ItemAllocationSchema = z.object({
  item_id: z.string().min(1).max(80),
  mode: z.enum(['equal', 'shares', 'quantity', 'exact']),
  participant_ids: z.array(z.string().min(1).max(80)).max(50),
  weights: z.record(z.string(), z.number().finite().min(0).max(10000)).optional(),
  exact_amounts: z.record(z.string(), z.number().finite().min(0).max(10_000_000)).optional(),
});

export const PaymentEntrySchema = z.object({
  id: z.string().min(1).max(80),
  participant_id: z.string().min(1).max(80),
  amount: z.number().finite().min(0).max(10_000_000),
  note: z.string().max(160).optional(),
});

export const ChargeOverrideSchema = z.object({
  type: z.enum(['tax', 'service_charge', 'discount']),
  participant_ids: z.array(z.string().min(1).max(80)).min(1).max(50),
  weights: z.record(z.string(), z.number().finite().min(0).max(10000)).optional(),
});

export const WorkspaceFocusSchema = z.enum([
  'overview',
  'receipt',
  'participants',
  'allocations',
  'payments',
  'settlement',
]);

export const ChatMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(['user', 'assistant', 'system']),
  text: z.string().max(4000),
  timestamp: z.string(),
  focus: WorkspaceFocusSchema.optional(),
  action_summary: z.array(z.string()).optional(),
  needs_clarification: z.boolean().optional(),
  engine: z.enum(['gemini', 'local-demo', 'deterministic']).optional(),
  participant_highlight: z.string().optional(),
});

export const ExpenseSnapshotSchema = z.object({
  receipt: ReceiptDataSchema.nullable(),
  participants: z.array(ParticipantSchema).max(50),
  allocations: z.array(ItemAllocationSchema).max(200),
  payments: z.array(PaymentEntrySchema).max(100),
  charge_overrides: z.array(ChargeOverrideSchema).max(10),
});

export const ExpenseStateSchema = ExpenseSnapshotSchema.extend({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(160),
  focus: WorkspaceFocusSchema,
  highlighted_participant_id: z.string().nullable().optional(),
  messages: z.array(ChatMessageSchema).max(200),
  undo_stack: z.array(ExpenseSnapshotSchema).max(30).default([]),
  created_at: z.string(),
  updated_at: z.string(),
});

export const CreateExpenseRequestSchema = z.object({
  mode: z.enum(['empty', 'demo', 'manual']).default('empty'),
  receipt: ReceiptDataSchema.optional(),
  participants: z.array(z.string().min(1).max(80)).optional(),
  title: z.string().min(1).max(160).optional(),
});

export const CommandRequestSchema = z.object({
  expense_id: z.string().min(1).max(120).optional(),
  expense: ExpenseStateSchema.optional(),
  message: z.string().min(1).max(1000),
});

export const AllocateRequestSchema = z.object({
  expense_id: z.string().min(1).max(120).optional(),
  expense: ExpenseStateSchema.optional(),
  allocations: z.array(ItemAllocationSchema).max(200),
  charge_overrides: z.array(ChargeOverrideSchema).max(10).optional(),
});

export const PaymentsRequestSchema = z.object({
  expense_id: z.string().min(1).max(120).optional(),
  expense: ExpenseStateSchema.optional(),
  payments: z.array(PaymentEntrySchema).max(100),
});

export const CalculateRequestSchema = z.object({
  expense_id: z.string().min(1).max(120).optional(),
  expense: ExpenseStateSchema.optional(),
});

export const LedgerSettlePairSchema = z.object({
  from_user_id: z.string().min(1).max(120),
  to_user_id: z.string().min(1).max(120),
  currency: CurrencySchema,
  amount: z.number().finite().positive().max(10_000_000),
});

export const LedgerClearSchema = z.object({
  scope: z.enum(['balances', 'history', 'all']),
});

export const ReceiptUpdateRequestSchema = z.object({
  expense_id: z.string().min(1).max(120).optional(),
  expense: ExpenseStateSchema.optional(),
  receipt: ReceiptDataSchema,
});

export const StructuredActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('add_participants'),
    names: z.array(z.string().min(1).max(80)).max(30),
    include_me: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('remove_participant'),
    name: z.string().min(1).max(80),
  }),
  z.object({
    type: z.literal('allocate_item'),
    item_query: z.string().min(1).max(160).optional(),
    item_queries: z.array(z.string().min(1).max(160)).min(1).max(50).optional(),
    mode: z.enum(['equal', 'shares', 'quantity', 'exact']),
    participant_names: z.array(z.string().min(1).max(80)).max(30),
    all_participants: z.boolean().optional(),
    weights: z.record(z.string(), z.number().finite().min(0).max(1000)).optional(),
    exact_amounts: z.record(z.string(), z.number().finite().min(0).max(10_000_000)).optional(),
    exclude_names: z.array(z.string().min(1).max(80)).optional(),
  }),
  z.object({
    type: z.literal('allocate_remaining_equal'),
    participant_names: z.array(z.string().min(1).max(80)).optional(),
    exclude_names: z.array(z.string().min(1).max(80)).optional(),
    exclude_items: z.array(z.string().min(1).max(160)).optional(),
    overwrite_existing: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('set_payment'),
    payments: z
      .array(
        z.object({
          name: z.string().min(1).max(80),
          amount: z.number().finite().min(0).max(10_000_000),
          note: z.string().max(160).optional(),
        }),
      )
      .min(1)
      .max(30),
    replace_existing: z.boolean(),
  }),
  z.object({
    type: z.literal('pay_full_bill'),
    name: z.string().min(1).max(80),
  }),
  z.object({
    type: z.literal('split_payment_equal'),
    participant_names: z.array(z.string().min(1).max(80)).min(1).max(30),
  }),
  z.object({
    type: z.literal('set_payment_shares'),
    shares: z
      .array(
        z.object({
          name: z.string().min(1).max(80),
          fraction: z.number().finite().min(0).max(1).optional(),
          amount: z.number().finite().min(0).max(10_000_000).optional(),
        }),
      )
      .min(1)
      .max(30),
    split_rest_among: z.union([z.literal('others'), z.array(z.string().min(1).max(80))]).optional(),
  }),
  z.object({
    type: z.literal('set_charge_override'),
    charge_type: z.enum(['tax', 'service_charge', 'discount']),
    participant_names: z.array(z.string().min(1).max(80)).min(1).max(30),
  }),
  z.object({
    type: z.literal('update_receipt_field'),
    field: z.enum(['tax', 'service_charge', 'discount', 'restaurant', 'subtotal', 'total']),
    value: z.union([z.number().finite().min(0).max(10_000_000), z.string().min(1).max(160)]),
  }),
  z.object({
    type: z.literal('update_item_price'),
    item_query: z.string().min(1).max(160),
    total_price: z.number().finite().min(0).max(10_000_000),
  }),
  z.object({ type: z.literal('undo_last') }),
  z.object({ type: z.literal('show_settlement') }),
  z.object({
    type: z.literal('show_participant'),
    name: z.string().min(1).max(80),
  }),
  z.object({
    type: z.literal('show_view'),
    view: WorkspaceFocusSchema,
  }),
  z.object({ type: z.literal('load_demo') }),
  z.object({ type: z.literal('new_expense') }),
  z.object({
    type: z.literal('clarify'),
    question: z.string().min(1).max(500),
  }),
]);
