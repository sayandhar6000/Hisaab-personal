import { useState } from 'react';
import { AlertTriangle, Check, FileText, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import type { CalculationResult, ReceiptData, ReceiptItem } from '../shared/types.ts';
import { formatMoney } from '../lib/format.ts';

interface ReceiptViewProps {
  receipt: ReceiptData | null;
  calculation: CalculationResult;
  onSaveReceipt: (receipt: ReceiptData) => Promise<void>;
  onUploadClick: () => void;
  onLoadDemo: () => void;
  isBusy: boolean;
}

export function ReceiptView({
  receipt,
  calculation,
  onSaveReceipt,
  onUploadClick,
  onLoadDemo,
  isBusy,
}: ReceiptViewProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ReceiptData | null>(null);
  const [imageError, setImageError] = useState(false);

  const startEdit = (seed?: ReceiptData) => {
    const base: ReceiptData = seed ?? receipt ?? {
      restaurant: 'New Restaurant',
      items: [
        {
          id: `item_${Date.now()}`,
          name: 'Shared Meal',
          quantity: 1,
          unit_price: 500,
          total_price: 500,
        },
      ],
      subtotal: 500,
      tax: 25,
      service_charge: 0,
      discount: 0,
      total: 525,
      currency: 'INR',
      uncertain_fields: [],
      source: 'manual',
    };
    setDraft(JSON.parse(JSON.stringify(base)));
    setEditing(true);
  };

  const recalcDraft = (next: ReceiptData): ReceiptData => {
    const subtotal = next.items.reduce((acc, i) => acc + (Number(i.total_price) || 0), 0);
    const roundedSub = Math.round(subtotal * 100) / 100;
    const total =
      Math.round(
        (roundedSub +
          (Number(next.tax) || 0) +
          (Number(next.service_charge) || 0) -
          (Number(next.discount) || 0)) *
          100,
      ) / 100;
    return { ...next, subtotal: roundedSub, total: Math.max(0, total) };
  };

  const updateItem = (idx: number, patch: Partial<ReceiptItem>) => {
    if (!draft) return;
    const items = draft.items.map((item, i) => {
      if (i !== idx) return item;
      const merged = { ...item, ...patch };
      if (patch.quantity !== undefined || patch.unit_price !== undefined) {
        if (patch.total_price === undefined) {
          merged.total_price =
            Math.round((Number(merged.quantity) || 1) * (Number(merged.unit_price) || 0) * 100) /
            100;
        }
      }
      return merged;
    });
    setDraft(recalcDraft({ ...draft, items }));
  };

  const addItem = () => {
    if (!draft) return;
    const items = [
      ...draft.items,
      {
        id: `item_${Date.now()}_${draft.items.length + 1}`,
        name: '',
        quantity: 1,
        unit_price: 0,
        total_price: 0,
      },
    ];
    setDraft(recalcDraft({ ...draft, items }));
  };

  const removeItem = (idx: number) => {
    if (!draft) return;
    const items = draft.items.filter((_, i) => i !== idx);
    setDraft(recalcDraft({ ...draft, items }));
  };

  const handleSave = async () => {
    if (!draft) return;
    const cleanedItems = draft.items.filter((i) => i.name.trim().length > 0);
    if (cleanedItems.length === 0) return;
    const finalDraft = recalcDraft({
      ...draft,
      restaurant: draft.restaurant.trim() || 'Manual Receipt',
      items: cleanedItems.map((i) => ({
        ...i,
        name: i.name.trim(),
        quantity: Number(i.quantity) > 0 ? Number(i.quantity) : 1,
        unit_price: Number(i.unit_price) || Number(i.total_price) || 0,
        total_price: Number(i.total_price) || 0,
        uncertain: false,
      })),
    });
    await onSaveReceipt(finalDraft);
    setEditing(false);
    setDraft(null);
  };

  if (!receipt && !editing) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.08] bg-[#111622] text-slate-400">
          <FileText className="h-5 w-5" />
        </div>
        <h3 className="font-display text-lg font-semibold text-[#eef1f7]">No receipt loaded</h3>
        <p className="mt-1.5 max-w-sm text-sm text-slate-400">
          Drop a restaurant receipt image to extract items automatically, or enter a bill manually.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onUploadClick}
            className="inline-flex items-center gap-2 rounded-lg bg-[#7c6cf6] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#6c5be8] whitespace-nowrap shrink-0"
          >
            <Upload className="h-4 w-4" />
            Upload receipt
          </button>
          <button
            type="button"
            onClick={() => startEdit()}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#111622] px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-[#171d2c] whitespace-nowrap shrink-0"
          >
            <Pencil className="h-4 w-4" />
            Enter manually
          </button>
          <button
            type="button"
            onClick={onLoadDemo}
            className="text-sm font-medium text-slate-400 hover:text-[#eef1f7] px-2 py-2 transition-colors whitespace-nowrap shrink-0"
          >
            Load demo
          </button>
        </div>
      </div>
    );
  }

  if (editing && draft) {
    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-[#eef1f7]">
              Edit receipt details
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Correct any item prices, tax, service charge, or discounts.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setDraft(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/[0.04]"
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#7c6cf6] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#6c5be8] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              Save receipt
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block">
            <span className="text-xs text-slate-400">Restaurant name</span>
            <input
              type="text"
              value={draft.restaurant}
              onChange={(e) => setDraft({ ...draft, restaurant: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#0b0f18] px-3 py-2 text-sm text-[#eef1f7] focus:border-[#7c6cf6] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-400">Date / note</span>
            <input
              type="text"
              value={draft.date ?? ''}
              onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              placeholder="Optional"
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#0b0f18] px-3 py-2 text-sm text-[#eef1f7] placeholder:text-slate-600 focus:border-[#7c6cf6] focus:outline-none"
            />
          </label>
        </div>

        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_64px_96px_32px] gap-2 text-xs text-slate-500 px-1">
            <span>Item</span>
            <span className="text-right">Qty</span>
            <span className="text-right">Total (₹)</span>
            <span />
          </div>
          {draft.items.map((item, idx) => (
            <div key={item.id} className="grid grid-cols-[1fr_64px_96px_32px] gap-2 items-center">
              <input
                type="text"
                value={item.name}
                placeholder="Item name"
                onChange={(e) => updateItem(idx, { name: e.target.value })}
                className="rounded-lg border border-white/[0.08] bg-[#0b0f18] px-3 py-1.5 text-sm text-[#eef1f7] focus:border-[#7c6cf6] focus:outline-none"
              />
              <input
                type="number"
                min="1"
                step="1"
                value={item.quantity}
                onChange={(e) => updateItem(idx, { quantity: Number(e.target.value) })}
                className="rounded-lg border border-white/[0.08] bg-[#0b0f18] px-2 py-1.5 text-right font-numeric text-sm text-[#eef1f7] focus:border-[#7c6cf6] focus:outline-none"
              />
              <input
                type="number"
                min="0"
                step="0.01"
                value={item.total_price}
                onChange={(e) => updateItem(idx, { total_price: Number(e.target.value) })}
                className="rounded-lg border border-white/[0.08] bg-[#0b0f18] px-2 py-1.5 text-right font-numeric text-sm text-[#eef1f7] focus:border-[#7c6cf6] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => removeItem(idx)}
                className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-rose-500/10 hover:text-rose-400 transition-colors"
                aria-label="Remove item"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={addItem}
            className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-[#9f93ff] hover:text-white transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Add line item
          </button>
        </div>

        <div className="grid grid-cols-3 gap-3 border-t border-white/[0.07] pt-4">
          <label className="block">
            <span className="text-xs text-slate-400">Tax (₹)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={draft.tax}
              onChange={(e) => setDraft(recalcDraft({ ...draft, tax: Number(e.target.value) }))}
              className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0b0f18] px-3 py-1.5 text-right font-numeric text-sm text-[#eef1f7] focus:border-[#7c6cf6] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-400">Service charge (₹)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={draft.service_charge}
              onChange={(e) =>
                setDraft(recalcDraft({ ...draft, service_charge: Number(e.target.value) }))
              }
              className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0b0f18] px-3 py-1.5 text-right font-numeric text-sm text-[#eef1f7] focus:border-[#7c6cf6] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-400">Discount (₹)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={draft.discount}
              onChange={(e) =>
                setDraft(recalcDraft({ ...draft, discount: Number(e.target.value) }))
              }
              className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0b0f18] px-3 py-1.5 text-right font-numeric text-sm text-[#eef1f7] focus:border-[#7c6cf6] focus:outline-none"
            />
          </label>
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.07] pt-3">
          <span className="text-sm text-slate-400">Reconciled total</span>
          <span className="font-numeric text-lg font-semibold text-[#eef1f7]">
            {formatMoney(draft.total, draft.currency)}
          </span>
        </div>
      </div>
    );
  }

  const activeReceipt = receipt!;
  const hasUncertain = activeReceipt.uncertain_fields.length > 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[230px_1fr] gap-6 items-start">
      {/* Receipt image preview */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0b0f18] overflow-hidden">
        {activeReceipt.image_url && !imageError ? (
          <img
            src={activeReceipt.image_url}
            alt={`Receipt from ${activeReceipt.restaurant}`}
            referrerPolicy="no-referrer"
            onError={() => setImageError(true)}
            className="w-full h-auto max-h-[360px] object-cover object-top"
          />
        ) : (
          <div className="flex flex-col items-center justify-center px-5 py-12 text-center bg-gradient-to-b from-[#111622] to-[#0b0f18]">
            <FileText className="h-7 w-7 text-slate-500 mb-2.5" />
            <p className="text-xs font-medium text-slate-300">{activeReceipt.restaurant}</p>
            <p className="mt-1 text-[11px] text-slate-500">
              {activeReceipt.source === 'manual' ? 'Manual entry' : 'No preview image'}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={onUploadClick}
          className="flex w-full items-center justify-center gap-1.5 border-t border-white/[0.07] py-2.5 text-xs font-medium text-slate-300 hover:bg-white/[0.04] hover:text-white transition-colors"
        >
          <Upload className="h-3.5 w-3.5" />
          Replace receipt
        </button>
      </div>

      {/* Extracted line item ledger */}
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.07] pb-3.5">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#eef1f7]">
              {activeReceipt.restaurant}
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              {activeReceipt.date ? `${activeReceipt.date} · ` : ''}
              {activeReceipt.items.length} items ·{' '}
              {activeReceipt.source === 'demo'
                ? 'Demo receipt'
                : activeReceipt.source === 'gemini'
                  ? 'Extracted via Gemini'
                  : 'Entered manually'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => startEdit(activeReceipt)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
          >
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </button>
        </div>

        {hasUncertain && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3.5 py-2.5 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
            <span>
              Some extracted values need confirmation ({activeReceipt.uncertain_fields.join(', ')}).
              Click Edit to verify before settling.
            </span>
          </div>
        )}

        <div className="divide-y divide-white/[0.06]">
          {activeReceipt.items.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-4 py-2.5 text-sm"
            >
              <div className="min-w-0">
                <p className="font-medium text-[#eef1f7] truncate">
                  {item.name}
                  {item.uncertain && (
                    <span className="ml-2 text-xs text-amber-400 font-normal">Verify</span>
                  )}
                </p>
                <p className="text-xs text-slate-500 font-numeric">
                  {item.quantity} × {formatMoney(item.unit_price, activeReceipt.currency)}
                </p>
              </div>
              <span className="font-numeric text-sm font-medium text-[#eef1f7] shrink-0">
                {formatMoney(item.total_price, activeReceipt.currency)}
              </span>
            </div>
          ))}
        </div>

        <div className="space-y-1.5 border-t border-white/[0.08] pt-3.5 text-sm">
          <div className="flex items-center justify-between text-slate-400">
            <span>Subtotal</span>
            <span className="font-numeric">{formatMoney(activeReceipt.subtotal, activeReceipt.currency)}</span>
          </div>
          {activeReceipt.tax > 0 && (
            <div className="flex items-center justify-between text-slate-400">
              <span>Tax</span>
              <span className="font-numeric">{formatMoney(activeReceipt.tax, activeReceipt.currency)}</span>
            </div>
          )}
          {activeReceipt.service_charge > 0 && (
            <div className="flex items-center justify-between text-slate-400">
              <span>Service charge</span>
              <span className="font-numeric">
                {formatMoney(activeReceipt.service_charge, activeReceipt.currency)}
              </span>
            </div>
          )}
          {activeReceipt.discount > 0 && (
            <div className="flex items-center justify-between text-emerald-400">
              <span>Discount</span>
              <span className="font-numeric">
                -{formatMoney(activeReceipt.discount, activeReceipt.currency)}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between border-t border-white/[0.08] pt-2.5 text-base font-semibold text-[#eef1f7]">
            <span>Total</span>
            <span className="font-numeric text-lg">
              {formatMoney(activeReceipt.total, activeReceipt.currency)}
            </span>
          </div>
        </div>

        {!calculation.totals_reconciled && (
          <p className="text-xs text-rose-300">
            Line items and extras do not match the printed total. Click Edit to adjust.
          </p>
        )}
      </div>
    </div>
  );
}
