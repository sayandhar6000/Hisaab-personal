import { motion } from 'framer-motion';
import { Check, Equal, Layers } from 'lucide-react';
import type {
  CalculationResult,
  ItemAllocation,
  Participant,
  ReceiptData,
} from '../shared/types.ts';
import { formatMoney, getAvatarStyle, getInitials } from '../lib/format.ts';

interface AllocationsViewProps {
  receipt: ReceiptData | null;
  participants: Participant[];
  allocations: ItemAllocation[];
  calculation: CalculationResult;
  highlightedParticipantId?: string | null;
  onHighlightParticipant: (id: string | null) => void;
  onUpdateAllocations: (next: ItemAllocation[]) => Promise<void>;
  onSplitAllEqually: () => Promise<void>;
  isBusy: boolean;
}

export function AllocationsView({
  receipt,
  participants,
  allocations,
  calculation,
  highlightedParticipantId,
  onHighlightParticipant,
  onUpdateAllocations,
  onSplitAllEqually,
  isBusy,
}: AllocationsViewProps) {
  if (!receipt || receipt.items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-[#111622] text-slate-400">
          <Layers className="h-5 w-5" />
        </div>
        <p className="text-sm font-medium text-slate-200">No items to allocate yet</p>
        <p className="mt-1 max-w-xs text-xs text-slate-400">
          Scan a receipt or load the demo first, then assign who had each dish.
        </p>
      </div>
    );
  }

  if (participants.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <p className="text-sm font-medium text-slate-200">Add participants to start splitting</p>
        <p className="mt-1 max-w-xs text-xs text-slate-400">
          Type &ldquo;Add Rahul, Priya, Arjun and Neha&rdquo; in the chat.
        </p>
      </div>
    );
  }

  const toggleParticipantOnItem = async (itemId: string, participantId: string) => {
    const existing = allocations.find((a) => a.item_id === itemId);
    const currentIds = existing ? [...existing.participant_ids] : [];
    const exists = currentIds.includes(participantId);
    const nextIds = exists
      ? currentIds.filter((id) => id !== participantId)
      : [...currentIds, participantId];

    const others = allocations.filter((a) => a.item_id !== itemId);
    const next =
      nextIds.length > 0
        ? [
            ...others,
            {
              item_id: itemId,
              mode: 'equal' as const,
              participant_ids: nextIds,
            },
          ]
        : others;

    await onUpdateAllocations(next);
  };

  const setAllOnItem = async (itemId: string) => {
    const others = allocations.filter((a) => a.item_id !== itemId);
    await onUpdateAllocations([
      ...others,
      {
        item_id: itemId,
        mode: 'equal',
        participant_ids: participants.map((p) => p.id),
      },
    ]);
  };

  const highlightedShare = highlightedParticipantId
    ? calculation.shares.find((s) => s.participant_id === highlightedParticipantId)
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[#eef1f7]">Item allocations</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {calculation.unallocated_item_ids.length === 0
              ? 'All items assigned · Tax and extras distributed proportionally'
              : `${calculation.unallocated_item_ids.length} item(s) still need participants`}
          </p>
        </div>

        <button
          type="button"
          disabled={isBusy}
          onClick={onSplitAllEqually}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#111622] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#182032] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Equal className="h-3.5 w-3.5 text-[#8b7cff]" />
          Split all equally
        </button>
      </div>

      {/* Item matrix */}
      <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#0c1018]">
        {receipt.items.map((item, idx) => {
          const alloc = allocations.find((a) => a.item_id === item.id);
          const assignedIds = new Set(alloc?.participant_ids ?? []);
          const unallocated = assignedIds.size === 0;
          const allAssigned = assignedIds.size === participants.length;

          return (
            <div key={item.id} className="px-4 py-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="font-numeric text-[11px] text-slate-500 shrink-0">
                      #{idx + 1}
                    </span>
                    <span className="text-sm font-medium text-[#eef1f7] truncate">{item.name}</span>
                    {unallocated && (
                      <span className="text-[11px] text-amber-400 shrink-0">Unassigned</span>
                    )}
                    {alloc && alloc.mode !== 'equal' && (
                      <span className="text-[11px] text-[#9f93ff] shrink-0 capitalize">
                        {alloc.mode}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 font-numeric">
                    {assignedIds.size > 0
                      ? `${assignedIds.size === participants.length ? 'Shared by everyone' : `Split ${assignedIds.size} ways`}`
                      : 'Click names below or describe in chat'}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-numeric text-sm font-semibold text-[#eef1f7]">
                    {formatMoney(item.total_price, receipt.currency)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {participants.map((p) => {
                  const active = assignedIds.has(p.id);
                  const style = getAvatarStyle(p.color_index);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => toggleParticipantOnItem(item.id, p.id)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'border-[#7c6cf6]/50 bg-[#7c6cf6]/18 text-white'
                          : 'border-white/[0.08] bg-transparent text-slate-400 hover:border-white/[0.16] hover:text-slate-200'
                      }`}
                    >
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-semibold ${style.bg} ${style.text}`}
                      >
                        {active ? <Check className="h-2.5 w-2.5" /> : getInitials(p.name)[0]}
                      </span>
                      {p.name}
                    </button>
                  );
                })}
                {!allAssigned && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setAllOnItem(item.id)}
                    className="px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-[#9f93ff] transition-colors whitespace-nowrap shrink-0"
                  >
                    Everyone
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Individual consumption breakdown */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h4 className="font-display text-sm font-semibold text-[#eef1f7]">
            Individual share breakdown
          </h4>
          {highlightedParticipantId && (
            <button
              type="button"
              onClick={() => onHighlightParticipant(null)}
              className="text-xs text-[#9f93ff] hover:text-white transition-colors"
            >
              Show everyone
            </button>
          )}
        </div>

        <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0c1018]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.07] text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Participant</th>
                <th className="px-4 py-2.5 font-medium text-right">Pre-tax</th>
                <th className="px-4 py-2.5 font-medium text-right">Tax</th>
                {receipt.service_charge > 0 && (
                  <th className="px-4 py-2.5 font-medium text-right">Service</th>
                )}
                {receipt.discount > 0 && (
                  <th className="px-4 py-2.5 font-medium text-right">Discount</th>
                )}
                <th className="px-4 py-2.5 font-medium text-right">Total share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {calculation.shares.map((s) => {
                const isHighlighted = highlightedParticipantId === s.participant_id;
                return (
                  <tr
                    key={s.participant_id}
                    onClick={() =>
                      onHighlightParticipant(isHighlighted ? null : s.participant_id)
                    }
                    className={`cursor-pointer transition-colors ${
                      isHighlighted ? 'bg-[#7c6cf6]/12' : 'hover:bg-white/[0.025]'
                    }`}
                  >
                    <td className="px-4 py-2.5 font-medium text-[#eef1f7]">{s.name}</td>
                    <td className="px-4 py-2.5 text-right font-numeric text-slate-300">
                      {formatMoney(s.pre_tax_share, receipt.currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-numeric text-slate-400">
                      {formatMoney(s.tax_share, receipt.currency)}
                    </td>
                    {receipt.service_charge > 0 && (
                      <td className="px-4 py-2.5 text-right font-numeric text-slate-400">
                        {formatMoney(s.service_charge_share, receipt.currency)}
                      </td>
                    )}
                    {receipt.discount > 0 && (
                      <td className="px-4 py-2.5 text-right font-numeric text-emerald-400">
                        -{formatMoney(s.discount_share, receipt.currency)}
                      </td>
                    )}
                    <td className="px-4 py-2.5 text-right font-numeric font-semibold text-[#eef1f7]">
                      {formatMoney(s.final_share, receipt.currency)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {highlightedShare && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border border-[#7c6cf6]/30 bg-[#7c6cf6]/[0.06] px-4 py-3.5"
          >
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm font-semibold text-[#eef1f7]">
                {highlightedShare.name}&rsquo;s items
              </p>
              <span className="font-numeric text-sm font-semibold text-[#c5bcff]">
                {formatMoney(highlightedShare.final_share, receipt.currency)}
              </span>
            </div>
            <div className="space-y-1">
              {highlightedShare.item_breakdown.map((b) => (
                <div
                  key={b.item_id}
                  className="flex items-center justify-between text-xs text-slate-300"
                >
                  <span>
                    {b.item_name}{' '}
                    <span className="text-slate-500">· {b.detail}</span>
                  </span>
                  <span className="font-numeric">
                    {formatMoney(b.amount, receipt.currency)}
                  </span>
                </div>
              ))}
              {highlightedShare.tax_share > 0 && (
                <div className="flex items-center justify-between text-xs text-slate-400 pt-1 border-t border-white/[0.06]">
                  <span>Proportional tax</span>
                  <span className="font-numeric">
                    {formatMoney(highlightedShare.tax_share, receipt.currency)}
                  </span>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </div>
    </div>
  );
}
