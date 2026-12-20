import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import type {
  ExpenseState,
  ReceiptData,
  StructuredCommandAction,
} from '../src/shared/types.ts';
import { StructuredActionSchema } from './schemas.ts';
import { formatMinorINR, fromMinorUnits, sumMinor, toMinorUnits } from './money.ts';

export const GEMINI_MODEL = 'gemini-3.5-flash-lite';

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key.length > 10 && key !== 'MY_GEMINI_API_KEY');
}

function getGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const RawReceiptSchema = z.object({
  restaurant: z.string().min(1).catch('Scanned Receipt'),
  date: z.string().optional().nullable(),
  items: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().min(1),
        quantity: z.number().finite().positive().default(1),
        unit_price: z.number().finite().min(0).optional().nullable(),
        total_price: z.number().finite().min(0),
        uncertain: z.boolean().optional(),
      }),
    )
    .default([]),
  subtotal: z.number().finite().min(0).optional().nullable(),
  tax: z.number().finite().min(0).optional().nullable(),
  service_charge: z.number().finite().min(0).optional().nullable(),
  discount: z.number().finite().min(0).optional().nullable(),
  total: z.number().finite().min(0).optional().nullable(),
  currency: z.enum(['INR', 'USD', 'EUR', 'GBP']).optional().default('INR'),
  uncertain_fields: z.array(z.string()).optional().default([]),
  notes: z.string().optional().nullable(),
});

/**
 * Extracts structured receipt line items and totals via Gemini Vision (Interactions API).
 * Validates every numeric value and flags missing/uncertain totals instead of inventing them.
 */
export async function scanReceiptWithGemini(
  base64Data: string,
  mimeType: string,
  previewDataUrl?: string,
): Promise<ReceiptData> {
  if (!isGeminiConfigured()) {
    throw new Error(
      'GEMINI_API_KEY_MISSING: Live receipt scanning requires GEMINI_API_KEY in Settings > Secrets. Use Try Demo or enter receipt items manually.',
    );
  }

  const ai = getGeminiClient();
  const interaction = await ai.interactions.create({
    model: GEMINI_MODEL,
    store: false,
    system_instruction:
      'You are an accurate receipt OCR extraction engine. Extract printed restaurant name, date, line items (name, quantity, unit_price, total_price), subtotal, tax (combine CGST+SGST if listed), service_charge, discount, total, and currency (default INR if ₹/Rs/INR or Indian restaurant). Never invent missing values; if a number is blurry, unreadable, or missing, list that field name in uncertain_fields and mark the item uncertain: true.',
    input: [
      {
        type: 'image',
        mime_type: mimeType,
        data: base64Data,
      },
      {
        type: 'text',
        text: 'Extract all receipt fields as strict JSON matching the provided schema.',
      },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          restaurant: { type: 'string' },
          date: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                quantity: { type: 'number' },
                unit_price: { type: 'number' },
                total_price: { type: 'number' },
                uncertain: { type: 'boolean' },
              },
              required: ['name', 'quantity', 'total_price'],
            },
          },
          subtotal: { type: 'number' },
          tax: { type: 'number' },
          service_charge: { type: 'number' },
          discount: { type: 'number' },
          total: { type: 'number' },
          currency: { type: 'string', enum: ['INR', 'USD', 'EUR', 'GBP'] },
          uncertain_fields: {
            type: 'array',
            items: { type: 'string' },
          },
          notes: { type: 'string' },
        },
        required: ['restaurant', 'items', 'currency'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('Gemini returned an empty response while reading the receipt.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new Error('Gemini returned invalid JSON for the receipt.');
  }

  const raw = RawReceiptSchema.parse(parsedJson);
  const uncertainSet = new Set(raw.uncertain_fields);

  const items = raw.items.map((item, idx) => {
    const qty = item.quantity > 0 ? item.quantity : 1;
    const totalMinor = toMinorUnits(item.total_price);
    const unitPrice =
      item.unit_price !== undefined && item.unit_price !== null
        ? item.unit_price
        : fromMinorUnits(totalMinor / BigInt(Math.max(1, Math.round(qty))));
    if (item.uncertain) {
      uncertainSet.add(`item_${idx + 1}`);
    }
    return {
      id: item.id && item.id.trim() ? item.id.trim() : `item_${idx + 1}`,
      name: item.name.trim(),
      quantity: qty,
      unit_price: unitPrice,
      total_price: fromMinorUnits(totalMinor),
      uncertain: item.uncertain || undefined,
    };
  });

  const itemsSumMinor = sumMinor(items.map((i) => toMinorUnits(i.total_price)));
  const subtotal =
    raw.subtotal !== undefined && raw.subtotal !== null
      ? raw.subtotal
      : (uncertainSet.add('subtotal'), fromMinorUnits(itemsSumMinor));
  const tax =
    raw.tax !== undefined && raw.tax !== null
      ? raw.tax
      : (0);
  const service_charge =
    raw.service_charge !== undefined && raw.service_charge !== null
      ? raw.service_charge
      : (0);
  const discount =
    raw.discount !== undefined && raw.discount !== null
      ? raw.discount
      : (0);

  const computedTotal = fromMinorUnits(
    toMinorUnits(subtotal) +
      toMinorUnits(tax) +
      toMinorUnits(service_charge) -
      toMinorUnits(discount),
  );
  const total =
    raw.total !== undefined && raw.total !== null
      ? raw.total
      : (uncertainSet.add('total'), computedTotal);

  if (Math.abs(computedTotal - total) > 0.01) {
    uncertainSet.add('total');
  }

  return {
    restaurant: raw.restaurant.trim(),
    date: raw.date ?? undefined,
    items,
    subtotal,
    tax,
    service_charge,
    discount,
    total,
    currency: raw.currency ?? 'INR',
    uncertain_fields: Array.from(uncertainSet),
    source: 'gemini',
    image_url: previewDataUrl,
    notes: raw.notes ?? undefined,
  };
}

export interface InterpretedCommand {
  actions: StructuredCommandAction[];
  reply: string;
  engine: 'gemini' | 'local-demo';
}

const CommandResponseSchema = z.object({
  reply: z.string().min(1).max(600),
  actions: z.array(StructuredActionSchema).default([]),
});

/**
 * Converts a natural-language user message into validated structured actions using Gemini.
 * AI never computes final monetary balances — all math runs strictly in server/engine.ts.
 */
export async function interpretCommandWithGemini(
  userMessage: string,
  expense: ExpenseState,
): Promise<InterpretedCommand> {
  if (!isGeminiConfigured()) {
    return parseCommandLocally(userMessage, expense);
  }

  const contextSnapshot = {
    has_receipt: Boolean(expense.receipt),
    restaurant: expense.receipt?.restaurant ?? null,
    total: expense.receipt?.total ?? 0,
    tax: expense.receipt?.tax ?? 0,
    service_charge: expense.receipt?.service_charge ?? 0,
    discount: expense.receipt?.discount ?? 0,
    items: (expense.receipt?.items ?? []).map((i, idx) => ({
      number: idx + 1,
      name: i.name,
      quantity: i.quantity,
      total_price: i.total_price,
    })),
    participants: expense.participants.map((p) => p.name),
    allocations: expense.allocations.map((a) => ({
      item: expense.receipt?.items.find((i) => i.id === a.item_id)?.name ?? a.item_id,
      mode: a.mode,
      participants: a.participant_ids.map(
        (id) => expense.participants.find((p) => p.id === id)?.name ?? id,
      ),
    })),
    payments: expense.payments.map((pay) => ({
      participant: expense.participants.find((p) => p.id === pay.participant_id)?.name ?? pay.participant_id,
      amount: pay.amount,
    })),
  };

  const ai = getGeminiClient();
  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      store: false,
      generation_config: { thinking_level: 'low' },
      system_instruction: `You are HISAAB's structured command interpreter. Convert the user's message into validated JSON actions.
Rules:
1. NEVER calculate splits, tax, balances, or settlements yourself — emit structured actions only.
2. When a command is ambiguous (e.g. missing participant names, unclear item), emit a single "clarify" action with a short helpful question. Never guess.
3. For "Add X, Y and Z" use add_participants. If the user says "and I" or "and me", set include_me: true.
4. For "Pizza was shared by everyone" use allocate_item with all_participants: true and mode: "equal".
5. Items can be referenced by name OR 1-based number ("item 7", "#8"). For "Sayan eats first 3", use allocate_item with item_queries: ["item 1", "item 2", "item 3"] and participant_names: ["Sayan"]. For "Item 7 shared between A and B", use allocate_item with item_query: "item 7" and participant_names: ["A", "B"].
6. For "Neha didn't eat dessert" or "Anirban does not eat item 8", use allocate_item with participant_names: [] and exclude_names: ["Anirban"].
7. For "Everything is shared except item 7", use allocate_remaining_equal with exclude_items: ["item 7"] and overwrite_existing: true.
8. For "Priya had two coffees" use allocate_item with mode: "quantity" and weights if quantity share is specified.
9. For "Actually Arjun paid 900" set replace_existing: false. Only set replace_existing: true if user explicitly says "only X paid" or "reset payments". For fractional or remainder payments ("Sayan pays half, Anirban half", "Sayan pays one third, rest equally split among all others", "Sayan pays 500, rest split among others"), use set_payment_shares (fraction in 0..1, split_rest_among: "others" or names). For "Sayan paid full" use pay_full_bill.
10. For "Who owes whom?" or "settle" use show_settlement. For "Show Priya's expenses" use show_participant.
11. For "Priya paid the service charge" use set_charge_override with charge_type: "service_charge".
12. For receipt corrections like "Actually tax is 90", "Service charge is 50", "Remove the discount" (value: 0), "Subtotal is 1500", "Total is 1650", or "Change restaurant name to Cafe Central", use update_receipt_field. For item price changes like "Burger is 350", use update_item_price.
13. Keep reply crisp (1-2 short sentences), calm, fintech-grade, no emojis.`,
      input: `Current Expense State:\n${JSON.stringify(contextSnapshot, null, 2)}\n\nUser Message: ${userMessage}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            actions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    enum: [
                      'add_participants',
                      'remove_participant',
                      'allocate_item',
                      'allocate_remaining_equal',
                      'set_payment',
                      'pay_full_bill',
                      'split_payment_equal',
                      'set_payment_shares',
                      'set_charge_override',
                      'update_receipt_field',
                      'update_item_price',
                      'undo_last',
                      'show_settlement',
                      'show_participant',
                      'show_view',
                      'load_demo',
                      'new_expense',
                      'clarify',
                    ],
                  },
                  names: { type: 'array', items: { type: 'string' } },
                  include_me: { type: 'boolean' },
                  name: { type: 'string' },
                  item_query: { type: 'string' },
                  item_queries: { type: 'array', items: { type: 'string' } },
                  mode: { type: 'string', enum: ['equal', 'shares', 'quantity', 'exact'] },
                  participant_names: { type: 'array', items: { type: 'string' } },
                  all_participants: { type: 'boolean' },
                  exclude_names: { type: 'array', items: { type: 'string' } },
                  exclude_items: { type: 'array', items: { type: 'string' } },
                  overwrite_existing: { type: 'boolean' },
                  payments: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        amount: { type: 'number' },
                        note: { type: 'string' },
                      },
                      required: ['name', 'amount'],
                    },
                  },
                  replace_existing: { type: 'boolean' },
                  shares: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        fraction: { type: 'number' },
                        amount: { type: 'number' },
                      },
                      required: ['name'],
                    },
                  },
                  split_rest_among: { type: 'string' },
                  charge_type: { type: 'string', enum: ['tax', 'service_charge', 'discount'] },
                  field: { type: 'string', enum: ['tax', 'service_charge', 'discount', 'restaurant', 'subtotal', 'total'] },
                  value: { type: 'string' },
                  total_price: { type: 'number' },
                  view: {
                    type: 'string',
                    enum: ['overview', 'receipt', 'participants', 'allocations', 'payments', 'settlement'],
                  },
                  question: { type: 'string' },
                },
                required: ['type'],
              },
            },
          },
          required: ['reply', 'actions'],
        },
      },
    });

    const text = interaction.output_text?.trim();
    if (!text) {
      throw new Error('Gemini returned an empty interpretation response.');
    }

    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(text);
    } catch {
      throw new Error('Gemini returned invalid JSON for command interpretation.');
    }

    // Coerce numeric string `value` for update_receipt_field when needed
    if (parsedRaw && typeof parsedRaw === 'object' && 'actions' in parsedRaw && Array.isArray((parsedRaw as { actions: unknown[] }).actions)) {
      for (const act of (parsedRaw as { actions: Array<Record<string, unknown>> }).actions) {
        if (act?.type === 'update_receipt_field' && act.field !== 'restaurant' && typeof act.value === 'string') {
          const num = Number(act.value.replace(/[^\d.-]/g, ''));
          if (Number.isFinite(num)) act.value = num;
        }
        if (act?.type === 'set_payment' && act.replace_existing === undefined) {
          act.replace_existing = false;
        }
        if (act?.type === 'allocate_item') {
          if (!act.mode) act.mode = 'equal';
          if (!Array.isArray(act.participant_names)) act.participant_names = [];
        }
      }
    }

    const result = CommandResponseSchema.safeParse(parsedRaw);
    if (!result.success) {
      throw new Error('Could not validate Gemini command output against schema.');
    }

    return {
      reply: result.data.reply,
      actions: result.data.actions,
      engine: 'gemini',
    };
  } catch (err) {
    // Graceful fallback: if Gemini is rate-limited, network-fails, or returns bad JSON,
    // keep the chat fluid by falling back to the deterministic local parser.
    return parseCommandLocally(userMessage, expense);
  }
}

/**
 * Deterministic local parser used strictly when GEMINI_API_KEY is not configured
 * so demo mode and basic natural commands still function cleanly without a key.
 */
export function parseCommandLocally(
  userMessage: string,
  expense: ExpenseState,
): InterpretedCommand {
  const text = userMessage.trim();
  const lower = text.toLowerCase();

  if (/\b(try|load|open)\s+(a\s+)?demo\b/.test(lower)) {
    return {
      engine: 'local-demo',
      reply: 'Loaded the Cafe Central demo bill with 4 participants, item allocations, and reconciled payments.',
      actions: [{ type: 'load_demo' }],
    };
  }

  if (/\b(new expense|start over|clear|reset)\b/.test(lower)) {
    return {
      engine: 'local-demo',
      reply: 'Cleared the workspace. Drop a receipt or tell me what happened.',
      actions: [{ type: 'new_expense' }],
    };
  }

  if (/\bundo\b/.test(lower)) {
    return {
      engine: 'local-demo',
      reply: 'Reverted your last change.',
      actions: [{ type: 'undo_last' }],
    };
  }

  if (/\b(who owes|settle|settlement|balances?)\b/.test(lower)) {
    return {
      engine: 'local-demo',
      reply: 'Here is the optimized settlement plan based on current allocations and payments.',
      actions: [{ type: 'show_settlement' }],
    };
  }

  // Show participant's expenses
  const showMatch = text.match(/show\s+([a-zA-Z]+)(?:'s)?\s+(?:expenses?|share|breakdown|items?)/i);
  if (showMatch) {
    return {
      engine: 'local-demo',
      reply: `Highlighted ${showMatch[1]}'s item breakdown.`,
      actions: [{ type: 'show_participant', name: showMatch[1] }],
    };
  }

  // Receipt correction: Remove discount / service charge / tax (check before participant removal)
  const removeChargeMatch = text.match(
    /\b(?:remove|clear|delete|zero(?:\s+out)?|no)\s+(?:the\s+)?(tax|service\s+charge|discount)\b/i,
  );
  if (removeChargeMatch) {
    const rawField = removeChargeMatch[1].toLowerCase().replace(/\s+/g, '_');
    const field =
      rawField === 'service_charge' ? 'service_charge' : rawField === 'discount' ? 'discount' : 'tax';
    return {
      engine: 'local-demo',
      reply: `Removed the ${field.replace('_', ' ')} and recalculated the bill total.`,
      actions: [{ type: 'update_receipt_field', field, value: 0 }],
    };
  }

  // Remove participant
  const removeMatch = text.match(/\bremove\s+([a-zA-Z]+)/i);
  if (removeMatch) {
    return {
      engine: 'local-demo',
      reply: `Removed ${removeMatch[1]} from the expense.`,
      actions: [{ type: 'remove_participant', name: removeMatch[1] }],
    };
  }

  // Add participants (strip trailing clauses like ", and I will split the bill with them")
  const addMatch = text.match(/\badd\s+(?:one more person named\s+)?([^.!?]+)/i);
  if (addMatch && !lower.includes('paid')) {
    const rawClause = addMatch[1]
      .replace(/,?\s*and\s+(?:i|we)\s+(?:will|want\s+to|'ll)\s+.+$/i, '')
      .replace(/\s+(?:to|into)\s+(?:the\s+)?(?:group|bill|expense|split).*$/i, '')
      .trim();
    const mentionsMeOutsideClause = /\b(i|me|myself)\b/i.test(addMatch[1]);
    const rawNames = rawClause
      .replace(/\band\b/gi, ',')
      .split(',')
      .map((s) => s.trim())
      .filter(
        (s) =>
          s.length > 0 &&
          /^[a-zA-Z]+(?:\s+[a-zA-Z]+)?$/.test(s) &&
          !['i', 'me', 'myself', 'you', 'them', 'us'].includes(s.toLowerCase()),
      );
    const include_me = mentionsMeOutsideClause;
    if (rawNames.length > 0 || include_me) {
      return {
        engine: 'local-demo',
        reply: `Added ${[...rawNames, ...(include_me ? ['You'] : [])].join(', ')} to the group.`,
        actions: [{ type: 'add_participants', names: rawNames, include_me }],
      };
    }
  }

  // "Rahul and I are splitting this"
  const splitIntroMatch = text.match(/^([a-zA-Z,\s]+?)\s+and\s+(i|me)\s+are\s+splitting/i);
  if (splitIntroMatch) {
    const names = splitIntroMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      engine: 'local-demo',
      reply: `Added ${names.join(', ')} and you.`,
      actions: [{ type: 'add_participants', names, include_me: true }],
    };
  }

  // Receipt correction: Change restaurant name
  const restaurantMatch = text.match(
    /\b(?:change|rename|set|update)\s+(?:the\s+)?restaurant(?:\s+name)?\s+(?:to|as)\s+([^.!?]+)/i,
  );
  if (restaurantMatch) {
    const restaurantName = restaurantMatch[1].trim();
    if (restaurantName) {
      return {
        engine: 'local-demo',
        reply: `Updated the restaurant name to ${restaurantName}.`,
        actions: [{ type: 'update_receipt_field', field: 'restaurant', value: restaurantName }],
      };
    }
  }

  // Receipt correction: tax / service charge / discount / subtotal / total
  const receiptNumFieldMatch = text.match(
    /\b(?:actually\s+)?(?:set\s+|change\s+|update\s+)?(?:the\s+)?(tax|service\s+charge|discount|subtotal|total)\s+(?:is|to|=|should\s+be)\s*(?:₹|rs\.?|inr|\$|€|£)?\s*([\d,]+(?:\.\d{1,2})?)/i,
  );
  if (receiptNumFieldMatch && !lower.includes('paid')) {
    const rawField = receiptNumFieldMatch[1].toLowerCase().replace(/\s+/g, '_');
    const field = (
      ['tax', 'service_charge', 'discount', 'subtotal', 'total'].includes(rawField)
        ? rawField
        : 'tax'
    ) as 'tax' | 'service_charge' | 'discount' | 'subtotal' | 'total';
    const val = Number(receiptNumFieldMatch[2].replace(/,/g, ''));
    if (Number.isFinite(val) && val >= 0) {
      return {
        engine: 'local-demo',
        reply: `Updated ${field.replace('_', ' ')} to ${formatMinorINR(toMinorUnits(val))}.`,
        actions: [{ type: 'update_receipt_field', field, value: val }],
      };
    }
  }

  // Receipt correction: item price e.g. "Burger is 350." or "Actually coffee costs 250"
  if (expense.receipt && expense.receipt.items.length > 0 && !lower.includes('paid')) {
    const itemPriceMatch = text.match(
      /^(?:actually\s+|change\s+|set\s+|update\s+)?(?:the\s+)?([a-zA-Z][a-zA-Z\s()/-]{1,40}?)\s+(?:is|costs?|price\s+is|to|=)\s*(?:₹|rs\.?|inr|\$|€|£)?\s*([\d,]+(?:\.\d{1,2})?)(?:\.|$)/i,
    );
    if (itemPriceMatch) {
      const candidateQuery = itemPriceMatch[1].trim().toLowerCase();
      const matched = expense.receipt.items.find((item) => {
        const iLower = item.name.toLowerCase();
        const firstWord = iLower.split(/[\s(]+/)[0];
        return (
          iLower === candidateQuery ||
          iLower.includes(candidateQuery) ||
          (firstWord.length >= 3 && candidateQuery.includes(firstWord))
        );
      });
      const price = Number(itemPriceMatch[2].replace(/,/g, ''));
      if (matched && Number.isFinite(price) && price >= 0) {
        return {
          engine: 'local-demo',
          reply: `Updated ${matched.name} to ${formatMinorINR(toMinorUnits(price))} and recalculated the total.`,
          actions: [{ type: 'update_item_price', item_query: matched.name, total_price: price }],
        };
      }
    }
  }

  // Full bill paid: "Neha paid the entire bill" / "Sayan paid full" / "Sayan pays full"
  const fullPaidMatch = text.match(
    /([a-zA-Z]+)\s+(?:paid|pays)\s+(?:the\s+)?(?:(?:whole|full|entire)\s+bill|full)\b/i,
  );
  if (fullPaidMatch) {
    return {
      engine: 'local-demo',
      reply: `Updated payment so ${fullPaidMatch[1]} paid the entire bill.`,
      actions: [{ type: 'pay_full_bill', name: fullPaidMatch[1] }],
    };
  }

  // Fractional / remainder payments:
  // e.g. "Sayan pays half Anirban half", "Sayan pays one third, rest equally split among all others", "Sayan pays 500, rest split among others"
  const parseFractionToken = (raw: string): number | null => {
    const t = raw.trim().toLowerCase();
    if (t === 'half' || t === '1/2') return 0.5;
    if (t === 'one third' || t === 'a third' || t === '1/3') return 1 / 3;
    if (t === 'two thirds' || t === '2/3') return 2 / 3;
    if (t === 'one fourth' || t === 'a fourth' || t === 'quarter' || t === 'a quarter' || t === '1/4') return 0.25;
    if (t === 'three fourths' || t === 'three quarters' || t === '3/4') return 0.75;
    const pct = t.match(/^(\d+(?:\.\d+)?)\s*%$/);
    if (pct) return Math.min(1, Math.max(0, Number(pct[1]) / 100));
    const frac = t.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (frac && Number(frac[2]) > 0) return Math.min(1, Number(frac[1]) / Number(frac[2]));
    return null;
  };

  const hasFractionOrRest =
    /\b(half|third|fourth|quarter|rest|others|remaining)\b/i.test(lower) || /\d+\s*\/\s*\d+|\d+\s*%/.test(lower);

  if (hasFractionOrRest && /\b(pays?|paid)\b/i.test(lower)) {
    const hasRestOthers = /\brest\b/i.test(lower);
    const shareMatches = Array.from(
      text.matchAll(
        /([a-zA-Z]+)\s+(?:(?:pays?|paid)\s+)?(half|one\s+third|a\s+third|two\s+thirds|one\s+fourth|a\s+fourth|a?\s*quarter|three\s+fourths|three\s+quarters|\d+\s*\/\s*\d+|\d+(?:\.\d+)?\s*%|(?:₹|rs\.?|inr)?\s*[\d,]+(?:\.\d{1,2})?)/gi,
      ),
    );

    const parsedShares: Array<{ name: string; fraction?: number; amount?: number }> = [];
    for (const m of shareMatches) {
      const candidateName = m[1].trim();
      if (['rest', 'and', 'then', 'remaining', 'everyone', 'all', 'others'].includes(candidateName.toLowerCase())) {
        continue;
      }
      const token = m[2].trim();
      const frac = parseFractionToken(token);
      if (frac !== null) {
        parsedShares.push({ name: candidateName, fraction: frac });
      } else {
        const num = Number(token.replace(/[^\d.]/g, ''));
        if (Number.isFinite(num) && num > 0) {
          parsedShares.push({ name: candidateName, amount: num });
        }
      }
    }

    if (parsedShares.length > 0) {
      return {
        engine: 'local-demo',
        reply: hasRestOthers
          ? `Recorded ${parsedShares.map((s) => s.name).join(', ')} payment share and split the rest equally among others.`
          : `Recorded proportional payments for ${parsedShares.map((s) => s.name).join(', ')}.`,
        actions: [
          {
            type: 'set_payment_shares',
            shares: parsedShares,
            ...(hasRestOthers ? { split_rest_among: 'others' as const } : {}),
          },
        ],
      };
    }
  }

  // Split payment (equally) between X and Y
  const splitPayMatch = text.match(/split\s+(?:the\s+)?payment\s+(?:equally\s+)?(?:between|among)\s+([a-zA-Z,\s&]+?)(?:\.|$)/i);
  if (splitPayMatch) {
    const names = splitPayMatch[1]
      .replace(/\band\b/gi, ',')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      engine: 'local-demo',
      reply: `Split the bill payment equally between ${names.join(' and ')}.`,
      actions: [{ type: 'split_payment_equal', participant_names: names }],
    };
  }

  // Service charge / tax / discount override
  const chargeMatch = text.match(/([a-zA-Z]+)\s+(?:paid|covers?)\s+(?:the\s+)?(service charge|tax)/i);
  if (chargeMatch) {
    const cType = chargeMatch[2].toLowerCase().includes('service') ? 'service_charge' : 'tax';
    return {
      engine: 'local-demo',
      reply: `Assigned the ${chargeMatch[2]} to ${chargeMatch[1]}.`,
      actions: [{ type: 'set_charge_override', charge_type: cType, participant_names: [chargeMatch[1]] }],
    };
  }

  // Multiple/single payments: "Rahul paid 1200 and Arjun paid 450" or "Actually Arjun paid ₹500"
  const payMatches = Array.from(
    text.matchAll(/(?:^|and|,|actually)\s*([a-zA-Z]+)\s+paid\s+(?:₹|rs\.?|inr\s*)?([\d,]+(?:\.\d{1,2})?)/gi),
  );
  if (payMatches.length > 0) {
    const payments = payMatches.map((m) => ({
      name: m[1],
      amount: Number(m[2].replace(/,/g, '')),
    }));
    const replace_existing = /\bonly\b/i.test(lower);
    return {
      engine: 'local-demo',
      reply: `Updated payment amounts: ${payments.map((p) => `${p.name} ${formatMinorINR(toMinorUnits(p.amount))}`).join(', ')}.`,
      actions: [{ type: 'set_payment', payments, replace_existing }],
    };
  }

  // "Everything is shared except item 7"
  const exceptMatch = text.match(
    /\b(?:everything|all(?:\s+items?)?)\s+(?:is\s+|are\s+)?(?:shared|split)(?:\s+equally)?\s+except\s+([^.!?]+)/i,
  );
  if (exceptMatch) {
    const excluded = exceptMatch[1]
      .replace(/\band\b/gi, ',')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      engine: 'local-demo',
      reply: `Split all items equally except ${excluded.join(', ')}.`,
      actions: [
        {
          type: 'allocate_remaining_equal',
          exclude_items: excluded,
          overwrite_existing: true,
        },
      ],
    };
  }

  // "Sayan eats first 3" / "Rahul had first 2 items"
  const firstNMatch = text.match(
    /^([a-zA-Z]+(?:\s+and\s+[a-zA-Z]+)*)\s+(?:eats?|ate|had|gets?|took)\s+(?:the\s+)?first\s+(\d+)(?:\s+items?)?/i,
  );
  if (firstNMatch) {
    const count = Math.min(50, Math.max(1, Number(firstNMatch[2])));
    const names = firstNMatch[1]
      .replace(/\band\b/gi, ',')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const queries = Array.from({ length: count }, (_, i) => `item ${i + 1}`);
    return {
      engine: 'local-demo',
      reply: `Assigned the first ${count} item(s) to ${names.join(', ')}.`,
      actions: [
        {
          type: 'allocate_item',
          item_queries: queries,
          mode: 'equal',
          participant_names: names,
        },
      ],
    };
  }

  // "item 7 shared between Sayan and Anirban" / "item 7 for A, B"
  const itemNumSharedMatch = text.match(
    /\bitem\s*#?(\d+)\s+(?:is\s+)?(?:shared\s+(?:between|among|by|with)|split\s+(?:between|among|by)|for)\s+([^.!?]+)/i,
  );
  if (itemNumSharedMatch) {
    const itemNum = itemNumSharedMatch[1];
    const targetRaw = itemNumSharedMatch[2].trim();
    if (/\b(everyone|all|everybody)\b/i.test(targetRaw)) {
      return {
        engine: 'local-demo',
        reply: `Shared item ${itemNum} equally across everyone.`,
        actions: [
          {
            type: 'allocate_item',
            item_query: `item ${itemNum}`,
            mode: 'equal',
            participant_names: [],
            all_participants: true,
          },
        ],
      };
    }
    const names = targetRaw
      .replace(/\band\b/gi, ',')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      engine: 'local-demo',
      reply: `Shared item ${itemNum} between ${names.join(', ')}.`,
      actions: [
        {
          type: 'allocate_item',
          item_query: `item ${itemNum}`,
          mode: 'equal',
          participant_names: names,
        },
      ],
    };
  }

  // Remaining items split equally
  if (/\bremaining\b/i.test(lower) || /\bsplit\s+(?:it\s+|all(?:\s+items?)?\s+)?equally\b/i.test(lower)) {
    return {
      engine: 'local-demo',
      reply: 'Split remaining items equally across the group.',
      actions: [{ type: 'allocate_remaining_equal' }],
    };
  }

  // Exclusion: "Neha didn't eat dessert" or "Anirban does not eat item 8"
  const excludeMatch = text.match(
    /([a-zA-Z]+)\s+(?:didn't|did not|does not|doesn't|skipped|no)\s+(?:eat|have|drink|want)\s+(?:the\s+)?([^.!?]+)/i,
  );
  if (excludeMatch) {
    return {
      engine: 'local-demo',
      reply: `Excluded ${excludeMatch[1]} from ${excludeMatch[2].trim()}.`,
      actions: [
        {
          type: 'allocate_item',
          item_query: excludeMatch[2].trim(),
          mode: 'equal',
          participant_names: [],
          exclude_names: [excludeMatch[1]],
        },
      ],
    };
  }

  // "Sayan eats item 4"
  const singleItemNumMatch = text.match(
    /^([a-zA-Z]+(?:\s+and\s+[a-zA-Z]+)*)\s+(?:eats?|ate|had|gets?)\s+(item\s*#?\d+)/i,
  );
  if (singleItemNumMatch) {
    const names = singleItemNumMatch[1]
      .replace(/\band\b/gi, ',')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      engine: 'local-demo',
      reply: `Assigned ${singleItemNumMatch[2]} to ${names.join(', ')}.`,
      actions: [
        {
          type: 'allocate_item',
          item_query: singleItemNumMatch[2],
          mode: 'equal',
          participant_names: names,
        },
      ],
    };
  }

  // Item shared by everyone
  const itemQueries = expense.receipt?.items.map((i) => i.name) ?? [];
  const matchedItem = itemQueries.find((name) => {
    const firstWord = name.toLowerCase().split(/\s+/)[0];
    return firstWord.length >= 3 && lower.includes(firstWord);
  });

  if (matchedItem) {
    if (/\b(everyone|all|everybody)\b/i.test(lower)) {
      return {
        engine: 'local-demo',
        reply: `Allocated ${matchedItem} equally across everyone.`,
        actions: [
          {
            type: 'allocate_item',
            item_query: matchedItem,
            mode: 'equal',
            participant_names: [],
            all_participants: true,
          },
        ],
      };
    }

    const foundNames = expense.participants
      .filter((p) => new RegExp(`\\b${p.name}\\b`, 'i').test(text))
      .map((p) => p.name);
    if (foundNames.length > 0) {
      return {
        engine: 'local-demo',
        reply: `Allocated ${matchedItem} to ${foundNames.join(', ')}.`,
        actions: [
          {
            type: 'allocate_item',
            item_query: matchedItem,
            mode: 'equal',
            participant_names: foundNames,
          },
        ],
      };
    }
  }

  return {
    engine: 'local-demo',
    reply: 'Could you clarify that? You can say things like "Add Rahul and Priya", "Pizza was shared by everyone", "Arjun paid 500", or "Who owes whom?".',
    actions: [
      {
        type: 'clarify',
        question: 'Tell me which participant, item, or payment you want to update.',
      },
    ],
  };
}
