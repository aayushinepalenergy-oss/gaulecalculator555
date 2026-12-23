/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Expense Tracker & Profit Reports — Hamro Pasal
 * Tracks Rent, Electricity, Staff Salary, Transport, Supplies
 * Computes Gross Profit & Net Profit accurately.
 */

import React, { useState, useEffect } from 'react';
import { Plus, Trash2, TrendingUp, TrendingDown, DollarSign, PieChart, Check } from 'lucide-react';
import { ShopProfile, ShopExpense } from '../types';
import { pasalStorage } from '../storage/pasalStorage';
import { playTapSound, playSuccessSound } from '../../utils/audio';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';

interface ExpenseTrackerViewProps {
  shop: ShopProfile;
}

export const ExpenseTrackerView: React.FC<ExpenseTrackerViewProps> = ({ shop }) => {
  const [expenses, setExpenses] = useState<ShopExpense[]>(pasalStorage.getExpenses(shop.id));
  const [metrics, setMetrics] = useState(pasalStorage.getFinancialSummary(shop.id));

  // Add Expense form
  const [title, setTitle] = useState<string>('');
  const [category, setCategory] = useState<ShopExpense['category']>('rent');
  const [amountStr, setAmountStr] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isAdding, setIsAdding] = useState<boolean>(false);
  const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<ShopExpense | null>(null);

  useEffect(() => {
    const unsub = pasalStorage.subscribe(() => {
      setExpenses(pasalStorage.getExpenses(shop.id));
      setMetrics(pasalStorage.getFinancialSummary(shop.id));
    });
    return unsub;
  }, [shop.id]);

  const handleAddExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(amountStr);
    if (!title.trim() || isNaN(amount) || amount <= 0) return;

    pasalStorage.createExpense({
      shopId: shop.id,
      title: title.trim(),
      category,
      amount,
      paymentMethod: 'cash',
      date: new Date().toISOString().split('T')[0],
      notes: notes.trim() || undefined,
    });

    playSuccessSound();
    setTitle('');
    setAmountStr('');
    setNotes('');
    setIsAdding(false);
  };

  const handleDeleteExpense = (exp: ShopExpense) => {
    playTapSound();
    setDeleteExpenseTarget(exp);
  };

  return (
    <div className="space-y-4 pb-20 select-none">
      {/* Profit & Loss Report Card */}
      <div className="p-5 rounded-2xl bg-[#12316B] dark:bg-[#0F1B33] text-white border border-[#0E2654] dark:border-[#1E325C] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-black text-sm uppercase text-white">नाफा/नोक्सान हिसाब (Profit & Loss)</h2>
            <p className="text-xs text-[#CBD8F5]">यो महिनाको वास्तविक विवरण</p>
          </div>
          <span className="px-2.5 py-1.5 rounded-xl bg-white/15 border border-white/15 text-[#93C5FD] font-black text-xs">
            {metrics.netProfit >= 0 ? '🟢 नाफा (Profit)' : '🔴 नोक्सान (Loss)'}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2.5 tabular-nums">
          <div className="p-3 rounded-xl bg-white/10 border border-white/15">
            <p className="text-[10px] text-[#CBD8F5] font-bold uppercase">कुल आम्दानी (Sales)</p>
            <p className="text-sm font-black text-white mt-1">रु {metrics.monthlySales.toLocaleString()}</p>
          </div>
          <div className="p-3 rounded-xl bg-white/10 border border-white/15">
            <p className="text-[10px] text-rose-200 font-bold uppercase">कुल खर्च (Expenses)</p>
            <p className="text-sm font-black text-rose-200 mt-1">रु {metrics.totalExpenses.toLocaleString()}</p>
          </div>
          <div className="p-3 rounded-xl bg-white/15 border border-white/25">
            <p className="text-[10px] text-[#93C5FD] font-bold uppercase">खुद नाफा (Net Profit)</p>
            <p className="text-sm font-black text-[#DBEAFE] mt-1">रु {metrics.netProfit.toLocaleString()}</p>
          </div>
        </div>
      </div>

      {/* Expenses List & Add Form */}
      <div className="bg-white dark:bg-[#111B2E] p-4 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-[#172B4D] dark:text-[#EFF4FB] uppercase">खर्च विवरण (Expenses List)</span>
          <button
            onClick={() => {
              playTapSound();
              setIsAdding(!isAdding);
            }}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] text-white font-extrabold text-xs flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>+ खर्च थप्नुहोस्</span>
          </button>
        </div>

        {/* Add Form */}
        {isAdding && (
          <form onSubmit={handleAddExpense} className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-2 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="खर्च शीर्षक (उदा: सटर भाडा, बत्ती महसुल)"
                className="min-h-[38px] bg-white dark:bg-[#111B2E] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as any)}
                className="min-h-[38px] bg-white dark:bg-[#111B2E] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
              >
                <option value="rent">सटर भाडा (Rent)</option>
                <option value="electricity">बत्ती/पानी (Electricity)</option>
                <option value="salary">कर्मचारी तलब (Salary)</option>
                <option value="transport">ढुवानी (Transport)</option>
                <option value="supplies">सामग्री/ग्यास (Supplies)</option>
                <option value="other">अन्य खर्च (Other)</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="number"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder="रकम (NPR)"
                className="min-h-[38px] bg-white dark:bg-[#111B2E] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 font-black text-rose-700 dark:text-rose-400 tabular-nums outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
              />
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="कैफियत (ऐच्छिक)"
                className="min-h-[38px] bg-white dark:bg-[#111B2E] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="submit"
                className="flex-1 min-h-[38px] py-2 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] text-white font-bold cursor-pointer"
              >
                सुरक्षित गर्नुहोस्
              </button>
              <button
                type="button"
                onClick={() => setIsAdding(false)}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#EEF2F7] dark:bg-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] font-bold cursor-pointer"
              >
                रद्द
              </button>
            </div>
          </form>
        )}

        {/* Expenses Feed */}
        <div className="space-y-2 max-h-[360px] overflow-y-auto">
          {expenses.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-[#94A3B8] text-center py-6">कुनै खर्च दर्ता गरिएको छैन।</p>
          ) : (
            expenses.map((exp) => (
              <div
                key={exp.id}
                className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between text-xs"
              >
                <div className="min-w-0 pr-2">
                  <p className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] truncate">{exp.title}</p>
                  <p className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                    {exp.category} • {exp.date} {exp.notes ? `(${exp.notes})` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2.5 flex-shrink-0">
                  <span className="font-black text-rose-700 dark:text-rose-400 text-sm tabular-nums">
                    रु {exp.amount.toLocaleString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteExpense(exp)}
                    className="p-1.5 rounded-lg text-[#667085] dark:text-[#94A3B8] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <ConfirmDialog
        isOpen={Boolean(deleteExpenseTarget)}
        language="ne"
        title="खर्च हटाउने?"
        message={
          deleteExpenseTarget
            ? `के तपाईं "${deleteExpenseTarget.title}" (रु ${deleteExpenseTarget.amount.toLocaleString()}) हटाउन निश्चित हुनुहुन्छ?`
            : ''
        }
        confirmLabel="हटाउनुहोस्"
        cancelLabel="रद्द गर्नुहोस्"
        destructive={true}
        onCancel={() => setDeleteExpenseTarget(null)}
        onConfirm={() => {
          if (!deleteExpenseTarget) return;
          playTapSound();
          pasalStorage.deleteExpense(shop.id, deleteExpenseTarget.id);
          setDeleteExpenseTarget(null);
        }}
      />
    </div>
  );
};
