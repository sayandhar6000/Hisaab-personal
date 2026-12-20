export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP';

export interface ReceiptItem {
  id: string;
  name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  uncertain?: boolean;
}

export interface ReceiptData {
  restaurant: string;
  date?: string;
  items: ReceiptItem[];
  subtotal: number;
  tax: number;
  service_charge: number;
  discount: number;
  total: number;
  currency: CurrencyCode;
  uncertain_fields: string[];
  source: 'gemini' | 'demo' | 'manual';
  image_url?: string;
  notes?: string;
}

export interface Participant {
  id: string;
  name: string;
  color_index: number;
  is_me?: boolean;
}

export type AllocationMode = 'equal' | 'shares' | 'quantity' | 'exact';

export interface ItemAllocation {
  item_id: string;
  mode: AllocationMode;
  participant_ids: string[];
  /** Relative weights/shares or quantities keyed by participant_id */
  weights?: Record<string, number>;
  /** Exact rupee/currency amounts keyed by participant_id (when mode === 'exact') */
  exact_amounts?: Record<string, number>;
}

export interface PaymentEntry {
  id: string;
  participant_id: string;
  amount: number;
  note?: string;
}

export interface ChargeOverride {
  type: 'tax' | 'service_charge' | 'discount';
  participant_ids: string[];
  weights?: Record<string, number>;
}

export interface ItemShareBreakdown {
  item_id: string;
  item_name: string;
  amount: number;
  detail: string;
}

export interface ParticipantShare {
  participant_id: string;
  name: string;
  pre_tax_share: number;
  tax_share: number;
  service_charge_share: number;
  discount_share: number;
  final_share: number;
  amount_paid: number;
  net_balance: number;
  item_breakdown: ItemShareBreakdown[];
}

export interface CalculationResult {
  currency: CurrencyCode;
  subtotal: number;
  items_sum: number;
  tax: number;
  service_charge: number;
  discount: number;
  bill_total: number;
  total_allocated: number;
  total_paid: number;
  unallocated_item_ids: string[];
  payment_discrepancy: number;
  totals_reconciled: boolean;
  shares_reconciled: boolean;
  payments_reconciled: boolean;
  is_ready_to_settle: boolean;
  shares: ParticipantShare[];
  validation_errors: string[];
  warnings: string[];
  rounding_note: string;
}

export interface SettlementTransfer {
  id: string;
  from_participant_id: string;
  from_name: string;
  to_participant_id: string;
  to_name: string;
  amount: number;
}

export interface PostSettlementBalance {
  participant_id: string;
  name: string;
  net_balance: number;
  post_settlement_balance: number;
}

export interface SettlementPlan {
  transfers: SettlementTransfer[];
  transfer_count: number;
  participant_final_balances: PostSettlementBalance[];
  all_settled: boolean;
  algorithm_note: string;
}

export type WorkspaceFocus =
  | 'overview'
  | 'receipt'
  | 'participants'
  | 'allocations'
  | 'payments'
  | 'settlement';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: string;
  focus?: WorkspaceFocus;
  action_summary?: string[];
  needs_clarification?: boolean;
  engine?: 'gemini' | 'local-demo' | 'deterministic';
  participant_highlight?: string;
}

export interface ExpenseSnapshot {
  receipt: ReceiptData | null;
  participants: Participant[];
  allocations: ItemAllocation[];
  payments: PaymentEntry[];
  charge_overrides: ChargeOverride[];
}

export interface ExpenseState extends ExpenseSnapshot {
  id: string;
  title: string;
  focus: WorkspaceFocus;
  highlighted_participant_id?: string | null;
  messages: ChatMessage[];
  undo_stack: ExpenseSnapshot[];
  created_at: string;
  updated_at: string;
}

export type StructuredCommandAction =
  | {
      type: 'add_participants';
      names: string[];
      include_me?: boolean;
    }
  | {
      type: 'remove_participant';
      name: string;
    }
  | {
      type: 'allocate_item';
      item_query?: string;
      item_queries?: string[];
      mode: AllocationMode;
      participant_names: string[];
      all_participants?: boolean;
      weights?: Record<string, number>;
      exact_amounts?: Record<string, number>;
      exclude_names?: string[];
    }
  | {
      type: 'allocate_remaining_equal';
      participant_names?: string[];
      exclude_names?: string[];
      exclude_items?: string[];
      overwrite_existing?: boolean;
    }
  | {
      type: 'set_payment';
      payments: Array<{ name: string; amount: number; note?: string }>;
      replace_existing: boolean;
    }
  | {
      type: 'pay_full_bill';
      name: string;
    }
  | {
      type: 'split_payment_equal';
      participant_names: string[];
    }
  | {
      type: 'set_payment_shares';
      shares: Array<{ name: string; fraction?: number; amount?: number }>;
      split_rest_among?: 'others' | string[];
    }
  | {
      type: 'set_charge_override';
      charge_type: 'tax' | 'service_charge' | 'discount';
      participant_names: string[];
    }
  | {
      type: 'update_receipt_field';
      field: 'tax' | 'service_charge' | 'discount' | 'restaurant' | 'subtotal' | 'total';
      value: number | string;
    }
  | {
      type: 'update_item_price';
      item_query: string;
      total_price: number;
    }
  | {
      type: 'undo_last';
    }
  | {
      type: 'show_settlement';
    }
  | {
      type: 'show_participant';
      name: string;
    }
  | {
      type: 'show_view';
      view: WorkspaceFocus;
    }
  | {
      type: 'load_demo';
    }
  | {
      type: 'new_expense';
    }
  | {
      type: 'clarify';
      question: string;
    };

export interface ExpenseApiResponse {
  expense: ExpenseState;
  calculation: CalculationResult;
  settlement: SettlementPlan | null;
  engine?: 'gemini' | 'local-demo' | 'deterministic';
  ai_configured: boolean;
  notice?: string;
}

export interface CommandApiResponse extends ExpenseApiResponse {
  reply: string;
  action_summary: string[];
  needs_clarification: boolean;
  actions: StructuredCommandAction[];
}

export interface HealthApiResponse {
  status: 'ok';
  ai_configured: boolean;
  model: string;
  currency_default: CurrencyCode;
}

export interface StoredUser {
  id: string;
  name: string;
  color_index: number;
  is_me: boolean;
  created_at: string;
  updated_at: string;
}

export interface PaymentHistoryEntry {
  id: string;
  expense_id: string;
  title: string;
  currency: CurrencyCode;
  bill_total: number;
  kind: 'expense' | 'settlement';
  payments: Array<{ user_id: string; name: string; amount: number; note?: string }>;
  transfers: Array<{
    from_user_id: string;
    from_name: string;
    to_user_id: string;
    to_name: string;
    amount: number;
  }>;
  recorded_at: string;
}

export interface LongTermDebt {
  id: string;
  from_user_id: string;
  from_name: string;
  to_user_id: string;
  to_name: string;
  currency: CurrencyCode;
  amount: number;
}

export interface LedgerResponse {
  users: StoredUser[];
  history: PaymentHistoryEntry[];
  balances: LongTermDebt[];
}
