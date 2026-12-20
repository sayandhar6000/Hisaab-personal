import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileText, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import type { CalculationResult, ReceiptData, ReceiptItem } from '../shared/types.ts';
import { formatMoney, getCurrencySymbol } from '../lib/format.ts';

interface ReceiptViewProps {
  receipt: ReceiptData | null;
  calculation: CalculationResult;
  onSaveReceipt: (receipt: ReceiptData) => Promise<void>;
  onUploadClick: () => void;
  onLoadDemo: () => void;
  isBusy: boolean;
}

type EditableField =
  | { kind: 'restaurant' }
  | { kind: 'subtotal' }
  | { kind: 'tax' }
  | { kind: 'service_charge' }
  | { kind: 'discount' }
  | { kind: 'total' }
  | { kind: 'item_name'; itemId: string }
  | { kind: 'item_price'; itemId: string };

const MAX_AMOUNT = 10_000_000;

function fieldKey(field: EditableField): string {
  if (field.kind === 'item_name' || field.kind === 'item_price') {
    return `${field.kind}:${field.itemId}`;
  }
  return field.kind;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function recalculateTotal(r: ReceiptData, baseSubtotal?: number): number {
  const base = baseSubtotal ?? r.items.reduce((acc, i) => acc + i.total_price, 0);
  return Math.max(0, roundMoney(base + r.tax + r.service_charge - r.discount));
}

export function ReceiptView({
  receipt,
  calculation,
  onSaveReceipt,
  onUploadClick,
  onLoadDemo,
  isBusy,
}: ReceiptViewProps) {
  const [editing, setEditing] = useState<EditableField | null>(null);
  const [draft, setDraft] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);

  const cancelRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const startManualReceipt = async () => {
    const starter: ReceiptData = {
      restaurant: 'Untitled Restaurant',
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
      tax: 0,
      service_charge: 0,
      discount: 0,
      total: 500,
      currency: 'INR',
      uncertain_fields: [],
      source: 'manual',
    };
    await onSaveReceipt(starter);
    setEditing({ kind: 'restaurant' });
    setDraft(starter.restaurant);
    setValidationError(null);
  };

  if (!receipt) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.08] bg-[#111622] text-slate-400">
          <FileText className="h-5 w-5" />
        </div>
        <h3 className="font-display text-lg font-semibold text-[#eef1f7]">No receipt loaded</h3>
        <p className="mt-1.5 max-w-sm text-sm text-slate-400">
          Drop a restaurant receipt image to extract items automatically, or start with a quick tap-to-edit bill.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={onUploadClick}
            className="inline-flex items-center gap-2 rounded-lg bg-[#7c6cf6] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#6c5be8] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Upload className="h-4 w-4" />
            Upload receipt
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void startManualReceipt()}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#111622] px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-[#171d2c] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Pencil className="h-4 w-4" />
            Enter manually
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onLoadDemo}
            className="text-sm font-medium text-slate-400 hover:text-[#eef1f7] px-2 py-2 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Load demo
          </button>
        </div>
      </div>
    );
  }

  const activeReceipt = receipt;
  const currencySymbol = getCurrencySymbol(activeReceipt.currency);
  const hasUncertain = activeReceipt.uncertain_fields.length > 0;
  const activeKey = editing ? fieldKey(editing) : null;

  const beginEdit = (field: EditableField, initialValue: string) => {
    if (isBusy) return;
    cancelRef.current = false;
    setValidationError(null);
    setDraft(initialValue);
    setEditing(field);
  };

  const cancelEdit = () => {
    cancelRef.current = true;
    setEditing(null);
    setDraft('');
    setValidationError(null);
  };

  const parseNumericDraft = (rawInput: string): number | null => {
    const cleaned = rawInput.trim().replace(/,/g, '');
    if (cleaned === '') return 0;
    const value = Number(cleaned);
    if (!Number.isFinite(value) || value < 0) {
      setValidationError('Enter a valid non-negative number.');
      return null;
    }
    if (value > MAX_AMOUNT) {
      setValidationError(`Must be under ${formatMoney(MAX_AMOUNT, activeReceipt.currency)}.`);
      return null;
    }
    return roundMoney(value);
  };

  const commitEdit = async (field: EditableField) => {
    if (cancelRef.current) {
      cancelRef.current = false;
      return;
    }

    if (field.kind === 'restaurant') {
      const nextName = draft.trim();
      if (!nextName) {
        setValidationError('Restaurant name cannot be empty.');
        return;
      }
      setEditing(null);
      setValidationError(null);
      if (nextName === activeReceipt.restaurant) return;
      await onSaveReceipt({ ...activeReceipt, restaurant: nextName });
      return;
    }

    if (field.kind === 'item_name') {
      const nextName = draft.trim();
      if (!nextName) {
        setValidationError('Item name cannot be empty.');
        return;
      }
      const target = activeReceipt.items.find((i) => i.id === field.itemId);
      setEditing(null);
      setValidationError(null);
      if (!target || target.name === nextName) return;
      const items = activeReceipt.items.map((item) =>
        item.id === field.itemId ? { ...item, name: nextName, uncertain: false } : item,
      );
      await onSaveReceipt({ ...activeReceipt, items });
      return;
    }

    const numeric = parseNumericDraft(draft);
    if (numeric === null) return;

    setEditing(null);
    setValidationError(null);

    if (field.kind === 'item_price') {
      const target = activeReceipt.items.find((i) => i.id === field.itemId);
      if (!target || Math.abs(target.total_price - numeric) < 0.005) return;
      const items: ReceiptItem[] = activeReceipt.items.map((item) =>
        item.id === field.itemId
          ? {
              ...item,
              total_price: numeric,
              unit_price: item.quantity > 0 ? roundMoney(numeric / item.quantity) : numeric,
              uncertain: false,
            }
          : item,
      );
      const nextSubtotal = roundMoney(items.reduce((acc, i) => acc + i.total_price, 0));
      const updated: ReceiptData = {
        ...activeReceipt,
        items,
        subtotal: nextSubtotal,
      };
      updated.total = recalculateTotal(updated, nextSubtotal);
      await onSaveReceipt(updated);
      return;
    }

    if (Math.abs(activeReceipt[field.kind] - numeric) < 0.005) return;

    const updated: ReceiptData = {
      ...activeReceipt,
      [field.kind]: numeric,
    };

    if (field.kind === 'subtotal') {
      updated.total = recalculateTotal(updated, numeric);
    } else if (field.kind !== 'total') {
      updated.total = recalculateTotal(updated);
    }

    await onSaveReceipt(updated);
  };

  const handleAddItem = async () => {
    if (isBusy) return;
    const newItem: ReceiptItem = {
      id: `item_${Date.now()}_${activeReceipt.items.length + 1}`,
      name: 'New item',
      quantity: 1,
      unit_price: 0,
      total_price: 0,
    };
    const items = [...activeReceipt.items, newItem];
    const subtotal = roundMoney(items.reduce((acc, i) => acc + i.total_price, 0));
    const next: ReceiptData = {
      ...activeReceipt,
      items,
      subtotal,
      total: recalculateTotal({ ...activeReceipt, items }, subtotal),
    };
    await onSaveReceipt(next);
    beginEdit({ kind: 'item_name', itemId: newItem.id }, newItem.name);
  };

  const handleRemoveItem = async (itemId: string) => {
    if (isBusy || activeReceipt.items.length <= 1) return;
    const items = activeReceipt.items.filter((i) => i.id !== itemId);
    const subtotal = roundMoney(items.reduce((acc, i) => acc + i.total_price, 0));
    const next: ReceiptData = {
      ...activeReceipt,
      items,
      subtotal,
      total: recalculateTotal({ ...activeReceipt, items }, subtotal),
    };
    await onSaveReceipt(next);
  };

  const renderInlineNumericRow = (
    field: Extract<EditableField, { kind: 'subtotal' | 'tax' | 'service_charge' | 'discount' | 'total' }>,
    label: string,
    value: number,
    options?: { prefix?: string; emphasized?: boolean; tone?: string },
  ) => {
    const isEditingRow = activeKey === fieldKey(field);
    const prefix = options?.prefix ?? '';

    return (
      <div
        className={`flex items-center justify-between gap-3 ${
          options?.emphasized
            ? 'border-t border-white/[0.08] pt-3 text-base font-semibold text-[#eef1f7]'
            : 'text-sm text-slate-400'
        }`}
      >
        <span className={options?.tone ?? undefined}>{label}</span>

        {isEditingRow ? (
          <div className="flex flex-col items-end gap-1">
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-numeric text-xs text-slate-500">
                {currencySymbol}
              </span>
              <input
                ref={inputRef}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                aria-label={`Edit ${label}`}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                onBlur={() => void commitEdit(field)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitEdit(field);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelEdit();
                  }
                }}
                className={`w-28 rounded-md border bg-[#07090f] pl-6 pr-2.5 py-1 text-right font-numeric text-sm text-[#eef1f7] focus:outline-none ${
                  validationError ? 'border-rose-400/70' : 'border-[#7c6cf6]/80'
                }`}
              />
            </div>
            {validationError && <span className="text-[11px] text-rose-400">{validationError}</span>}
          </div>
        ) : (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => beginEdit(field, value > 0 ? String(value) : '')}
            className={`group inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-numeric transition-colors hover:bg-white/[0.05] ${
              options?.emphasized
                ? 'text-lg font-semibold text-[#eef1f7]'
                : value === 0
                  ? 'text-slate-600 hover:text-slate-300'
                  : options?.tone ?? 'text-slate-200'
            }`}
            title={`Tap to edit ${label.toLowerCase()}`}
          >
            <span>
              {value === 0 && !options?.emphasized
                ? formatMoney(0, activeReceipt.currency)
                : `${prefix}${formatMoney(value, activeReceipt.currency)}`}
            </span>
            <Pencil className="h-3 w-3 text-slate-500 opacity-0 group-hover:opacity-80 transition-opacity" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-6 items-start">
      {/* Receipt image preview */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0b0f18] overflow-hidden">
        {activeReceipt.image_url && !imageError ? (
          <img
            src={activeReceipt.image_url}
            alt={`Receipt from ${activeReceipt.restaurant}`}
            referrerPolicy="no-referrer"
            onError={() => setImageError(true)}
            className="w-full h-auto max-h-[340px] object-cover object-top"
          />
        ) : (
          <div className="flex flex-col items-center justify-center px-5 py-11 text-center bg-gradient-to-b from-[#111622] to-[#0b0f18]">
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

      {/* Tap-to-edit receipt summary */}
      <div className="space-y-4">
        <div className="border-b border-white/[0.07] pb-3.5">
          {activeKey === 'restaurant' ? (
            <div className="space-y-1">
              <input
                ref={inputRef}
                type="text"
                aria-label="Edit restaurant name"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                onBlur={() => void commitEdit({ kind: 'restaurant' })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitEdit({ kind: 'restaurant' });
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelEdit();
                  }
                }}
                className={`w-full rounded-lg border bg-[#07090f] px-3 py-1.5 font-display text-lg font-semibold text-[#eef1f7] focus:outline-none ${
                  validationError ? 'border-rose-400/70' : 'border-[#7c6cf6]/80'
                }`}
              />
              {validationError && <p className="text-[11px] text-rose-400">{validationError}</p>}
            </div>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => beginEdit({ kind: 'restaurant' }, activeReceipt.restaurant)}
              className="group inline-flex items-center gap-2 rounded-md -ml-1.5 px-1.5 py-0.5 text-left hover:bg-white/[0.04] transition-colors"
              title="Tap to edit restaurant name"
            >
              <h3 className="font-display text-lg font-semibold text-[#eef1f7]">
                {activeReceipt.restaurant}
              </h3>
              <Pencil className="h-3.5 w-3.5 text-slate-500 opacity-0 group-hover:opacity-80 transition-opacity" />
            </button>
          )}
          <p className="mt-0.5 text-xs text-slate-400">
            {activeReceipt.date ? `${activeReceipt.date} · ` : ''}
            {activeReceipt.items.length} items · Tap any field to edit inline
          </p>
        </div>

        {hasUncertain && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3.5 py-2.5 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
            <span>
              Check highlighted values ({activeReceipt.uncertain_fields.join(', ')}). Tap a field to correct it or tell HISAAB in chat.
            </span>
          </div>
        )}

        <div className="divide-y divide-white/[0.06]">
          {activeReceipt.items.map((item) => {
            const editingName = activeKey === fieldKey({ kind: 'item_name', itemId: item.id });
            const editingPrice = activeKey === fieldKey({ kind: 'item_price', itemId: item.id });

            return (
              <div
                key={item.id}
                className="group flex items-center justify-between gap-3 py-2.5 text-sm"
              >
                <div className="min-w-0 flex-1">
                  {editingName ? (
                    <div className="space-y-1">
                      <input
                        ref={inputRef}
                        type="text"
                        aria-label={`Edit name for ${item.name}`}
                        value={draft}
                        onChange={(e) => {
                          setDraft(e.target.value);
                          if (validationError) setValidationError(null);
                        }}
                        onBlur={() => void commitEdit({ kind: 'item_name', itemId: item.id })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitEdit({ kind: 'item_name', itemId: item.id });
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEdit();
                          }
                        }}
                        className={`w-full rounded-md border bg-[#07090f] px-2.5 py-1 text-sm text-[#eef1f7] focus:outline-none ${
                          validationError ? 'border-rose-400/70' : 'border-[#7c6cf6]/80'
                        }`}
                      />
                      {validationError && (
                        <p className="text-[11px] text-rose-400">{validationError}</p>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => beginEdit({ kind: 'item_name', itemId: item.id }, item.name)}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md -ml-1.5 px-1.5 py-0.5 text-left hover:bg-white/[0.04] transition-colors"
                      title="Tap to edit item name"
                    >
                      <span className="font-medium text-[#eef1f7] truncate">{item.name}</span>
                      {item.uncertain && (
                        <span className="text-xs text-amber-400 font-normal shrink-0">Verify</span>
                      )}
                    </button>
                  )}
                  <p className="text-xs text-slate-500 font-numeric mt-0.5">
                    {item.quantity} × {formatMoney(item.unit_price, activeReceipt.currency)}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {editingPrice ? (
                    <div className="flex flex-col items-end gap-1">
                      <div className="relative">
                        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-numeric text-xs text-slate-500">
                          {currencySymbol}
                        </span>
                        <input
                          ref={inputRef}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="0.01"
                          aria-label={`Edit price for ${item.name}`}
                          value={draft}
                          onChange={(e) => {
                            setDraft(e.target.value);
                            if (validationError) setValidationError(null);
                          }}
                          onBlur={() => void commitEdit({ kind: 'item_price', itemId: item.id })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitEdit({ kind: 'item_price', itemId: item.id });
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelEdit();
                            }
                          }}
                          className={`w-24 rounded-md border bg-[#07090f] pl-6 pr-2 py-1 text-right font-numeric text-sm text-[#eef1f7] focus:outline-none ${
                            validationError ? 'border-rose-400/70' : 'border-[#7c6cf6]/80'
                          }`}
                        />
                      </div>
                      {validationError && (
                        <span className="text-[11px] text-rose-400">{validationError}</span>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        beginEdit({ kind: 'item_price', itemId: item.id }, String(item.total_price))
                      }
                      className="rounded-md px-2 py-0.5 font-numeric text-sm font-medium text-[#eef1f7] hover:bg-white/[0.05] transition-colors"
                      title="Tap to edit item price"
                    >
                      {formatMoney(item.total_price, activeReceipt.currency)}
                    </button>
                  )}

                  {activeReceipt.items.length > 1 && !editingPrice && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleRemoveItem(item.id)}
                      className="rounded-md p-1 text-slate-600 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-rose-500/10 hover:text-rose-400 transition-all"
                      aria-label={`Remove ${item.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => void handleAddItem()}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-[#a599ff] transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          Add item
        </button>

        <div className="space-y-2 border-t border-white/[0.08] pt-3.5">
          {renderInlineNumericRow({ kind: 'subtotal' }, 'Subtotal', activeReceipt.subtotal)}
          {renderInlineNumericRow({ kind: 'tax' }, 'Tax', activeReceipt.tax)}
          {renderInlineNumericRow(
            { kind: 'service_charge' },
            'Service charge',
            activeReceipt.service_charge,
          )}
          {renderInlineNumericRow(
            { kind: 'discount' },
            'Discount',
            activeReceipt.discount,
            activeReceipt.discount > 0 ? { prefix: '-', tone: 'text-emerald-400' } : undefined,
          )}
          {renderInlineNumericRow({ kind: 'total' }, 'Total', activeReceipt.total, {
            emphasized: true,
          })}
        </div>

        {!calculation.totals_reconciled && (
          <p className="text-xs text-rose-300">
            Line items and extras differ from the printed total. Tap any figure above to adjust.
          </p>
        )}

        <p className="text-[11.5px] text-slate-500">
          Try: &ldquo;Actually tax is 90&rdquo;, &ldquo;Burger is 350&rdquo;, &ldquo;Service charge is 50&rdquo;, or &ldquo;Remove the discount.&rdquo;
        </p>
      </div>
    </div>
  );
}
