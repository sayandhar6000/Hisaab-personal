import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, CreditCard, Equal, Pencil } from 'lucide-react';
import type { CalculationResult, Participant, PaymentEntry } from '../shared/types.ts';
import { formatMoney, getAvatarStyle, getCurrencySymbol, getInitials } from '../lib/format.ts';

interface PaymentsViewProps {
  participants: Participant[];
  payments: PaymentEntry[];
  calculation: CalculationResult;
  onSavePayments: (payments: PaymentEntry[]) => Promise<void>;
  onSplitPaymentEqually: () => Promise<void>;
  onFullBillPaidBy: (name: string) => Promise<void>;
  isBusy: boolean;
}

const MAX_PAYMENT_AMOUNT = 10_000_000;

export function PaymentsView({
  participants,
  payments,
  calculation,
  onSavePayments,
  onSplitPaymentEqually,
  onFullBillPaidBy,
  isBusy,
}: PaymentsViewProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState('');
  const [inlineError, setInlineError] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const amountByParticipant = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of participants) {
      const sum = payments
        .filter((e) => e.participant_id === p.id)
        .reduce((acc, e) => acc + e.amount, 0);
      map.set(p.id, Math.round(sum * 100) / 100);
    }
    return map;
  }, [participants, payments]);

  useEffect(() => {
    if (editingId && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingId]);

  if (participants.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#111622] text-slate-400">
          <CreditCard className="h-5 w-5" />
        </div>
        <p className="text-sm font-medium text-slate-200">No payers recorded yet</p>
        <p className="mt-1 max-w-xs text-xs text-slate-400">
          Add participants in chat first, then tell HISAAB who paid how much.
        </p>
      </div>
    );
  }

  const startEditing = (participantId: string) => {
    if (isBusy) return;
    const current = amountByParticipant.get(participantId) ?? 0;
    cancelRef.current = false;
    setInlineError(null);
    setDraftValue(current > 0 ? String(current) : '');
    setEditingId(participantId);
  };

  const cancelEditing = () => {
    cancelRef.current = true;
    setEditingId(null);
    setDraftValue('');
    setInlineError(null);
  };

  const commitInlineEdit = async (participantId: string) => {
    if (cancelRef.current) {
      cancelRef.current = false;
      return;
    }

    const raw = draftValue.trim();
    let parsed = 0;

    if (raw !== '') {
      const normalized = raw.replace(/,/g, '');
      parsed = Number(normalized);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setInlineError('Enter a valid non-negative amount.');
        return;
      }
      if (parsed > MAX_PAYMENT_AMOUNT) {
        setInlineError(`Amount must be under ${formatMoney(MAX_PAYMENT_AMOUNT, calculation.currency)}.`);
        return;
      }
    }

    const nextAmount = Math.round(parsed * 100) / 100;
    const currentAmount = amountByParticipant.get(participantId) ?? 0;

    setEditingId(null);
    setDraftValue('');
    setInlineError(null);

    if (Math.abs(nextAmount - currentAmount) < 0.005) {
      return;
    }

    const nextEntries: PaymentEntry[] = [];
    for (const p of participants) {
      if (p.id === participantId) {
        if (nextAmount > 0) {
          const existing = payments.find((e) => e.participant_id === p.id);
          nextEntries.push({
            id: existing?.id ?? `pay_${p.id}`,
            participant_id: p.id,
            amount: nextAmount,
            note: existing?.note,
          });
        }
      } else {
        const otherEntries = payments.filter((e) => e.participant_id === p.id && e.amount > 0);
        nextEntries.push(...otherEntries);
      }
    }

    await onSavePayments(nextEntries);
  };

  // Live optimistic preview while editing an inline amount (server calculation remains authoritative)
  const billTotal = calculation.bill_total;
  let displayTotalPaid = calculation.total_paid;
  if (editingId) {
    const raw = draftValue.trim().replace(/,/g, '');
    const numeric = raw === '' ? 0 : Number(raw);
    if (Number.isFinite(numeric) && numeric >= 0 && numeric <= MAX_PAYMENT_AMOUNT) {
      const prev = amountByParticipant.get(editingId) ?? 0;
      displayTotalPaid = Math.round((calculation.total_paid - prev + numeric) * 100) / 100;
    }
  }

  const displayDiscrepancy = Math.round((displayTotalPaid - billTotal) * 100) / 100;
  const displayReconciled = editingId
    ? Math.abs(displayDiscrepancy) < 0.005
    : calculation.payments_reconciled;
  const progress = billTotal > 0 ? Math.min(100, (displayTotalPaid / billTotal) * 100) : 0;
  const currencySymbol = getCurrencySymbol(calculation.currency);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[#eef1f7]">Payments</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Tap any amount to edit inline, or say &ldquo;Arjun paid 900&rdquo; in chat.
          </p>
        </div>
        <button
          type="button"
          disabled={isBusy || billTotal <= 0}
          onClick={() => void onSplitPaymentEqually()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#111622] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#182032] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
        >
          <Equal className="h-3.5 w-3.5 text-[#4d8dff]" />
          Split equally
        </button>
      </div>

      {/* Live Reconciliation Bar */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0c1018] p-4 space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <span className="text-xs text-slate-400">Recorded payments</span>
            <p className="font-numeric text-xl font-semibold text-[#eef1f7] mt-0.5">
              {formatMoney(displayTotalPaid, calculation.currency)}
              <span className="text-sm font-normal text-slate-500">
                {' '}
                / {formatMoney(billTotal, calculation.currency)}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs font-medium">
            {displayReconciled ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span className="text-emerald-400">Reconciled</span>
              </>
            ) : (
              <>
                <AlertCircle className="h-4 w-4 text-amber-400" />
                <span className="text-amber-300 font-numeric">
                  {displayDiscrepancy < 0
                    ? `${formatMoney(Math.abs(displayDiscrepancy), calculation.currency)} remaining`
                    : `${formatMoney(displayDiscrepancy, calculation.currency)} overpaid`}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              displayReconciled
                ? 'bg-emerald-400'
                : displayDiscrepancy > 0
                  ? 'bg-rose-400'
                  : 'bg-[#4d8dff]'
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {/* Inline tap-to-edit payment rows */}
      <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#0c1018]">
        {participants.map((p) => {
          const style = getAvatarStyle(p.color_index);
          const share = calculation.shares.find((s) => s.participant_id === p.id);
          const paid = amountByParticipant.get(p.id) ?? 0;
          const note = payments.find((e) => e.participant_id === p.id && e.note)?.note;
          const isEditing = editingId === p.id;

          return (
            <div
              key={p.id}
              className="group flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-white/[0.015]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${style.bg} ${style.text} ${style.ring}`}
                >
                  {getInitials(p.name)}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-[#eef1f7] truncate">{p.name}</p>
                    {note && (
                      <span className="hidden sm:inline text-[11px] text-slate-500 truncate">
                        · {note}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 font-numeric">
                    Share {formatMoney(share?.final_share ?? 0, calculation.currency)}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 shrink-0">
                {!isEditing && billTotal > 0 && Math.abs(paid - billTotal) > 0.005 && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onFullBillPaidBy(p.name)}
                    className="text-[11px] text-slate-500 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 hover:text-[#9f93ff] px-2 py-1 transition-all whitespace-nowrap"
                  >
                    Paid all
                  </button>
                )}

                {isEditing ? (
                  <div className="flex flex-col items-end gap-1">
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-numeric text-xs text-slate-500">
                        {currencySymbol}
                      </span>
                      <input
                        ref={inputRef}
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        placeholder="0"
                        aria-label={`Payment amount for ${p.name}`}
                        value={draftValue}
                        onChange={(e) => {
                          setDraftValue(e.target.value);
                          if (inlineError) setInlineError(null);
                        }}
                        onBlur={() => void commitInlineEdit(p.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitInlineEdit(p.id);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEditing();
                          }
                        }}
                        className={`w-32 rounded-lg border bg-[#07090f] pl-7 pr-3 py-1.5 text-right font-numeric text-sm text-[#eef1f7] placeholder:text-slate-600 focus:outline-none ${
                          inlineError
                            ? 'border-rose-400/70 focus:border-rose-400'
                            : 'border-[#7c6cf6]/80 focus:border-[#7c6cf6]'
                        }`}
                      />
                    </div>
                    {inlineError ? (
                      <span className="text-[11px] text-rose-400">{inlineError}</span>
                    ) : (
                      <span className="text-[10.5px] text-slate-500">Enter to save · Esc to cancel</span>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => startEditing(p.id)}
                    aria-label={`Edit payment for ${p.name}, currently ${formatMoney(paid, calculation.currency)}`}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-numeric text-sm font-medium transition-colors ${
                      paid > 0
                        ? 'border-white/[0.08] bg-[#111622] text-[#eef1f7] hover:border-[#7c6cf6]/60 hover:bg-[#171e30]'
                        : 'border-dashed border-white/[0.12] bg-transparent text-slate-500 hover:border-[#7c6cf6]/50 hover:text-slate-200'
                    }`}
                  >
                    <span>{paid > 0 ? formatMoney(paid, calculation.currency) : 'Add amount'}</span>
                    <Pencil className="h-3 w-3 text-slate-500 opacity-70" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[11.5px] text-slate-500">
        Try: &ldquo;Actually {participants[0].name} paid 500&rdquo;, &ldquo;Only {participants[participants.length - 1].name} paid the entire bill&rdquo;, or &ldquo;Split the payment equally between {participants.slice(0, 2).map((p) => p.name).join(' and ')}.&rdquo;
      </p>
    </div>
  );
}
