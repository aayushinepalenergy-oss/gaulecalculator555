/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Collect Payment Modal — Hamro Pasal
 * Allows collecting partial or full debt payment against customer outstanding balance
 */

import React, { useState } from 'react';
import { X, Check, Banknote, CreditCard, Wallet, Smartphone, ArrowRight } from 'lucide-react';
import { CustomerRecord, PaymentMethod } from '../types';
import { pasalStorage } from '../storage/pasalStorage';
import { pasalFirestoreSync } from '../storage/pasalFirestoreSync';
import { playTapSound, playSuccessSound } from '../../utils/audio';
import { Language } from '../../types';
import { translateUserData, localizeNumberString } from '../../utils/universalTranslator';
import { pick5 } from '../../utils/i18nHelper';

import { NepaliBSDatePicker } from '../../components/common/NepaliBSDatePicker';
import { LazyImage } from '../../components/common/LazyImage';
import { useDuplicateSubmitGuard } from '../../utils/formValidation';

interface CollectPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: CustomerRecord;
  appLanguage?: Language;
  onPaymentCollected?: () => void;
}

export const CollectPaymentModal: React.FC<CollectPaymentModalProps> = ({
  isOpen,
  onClose,
  customer,
  appLanguage = 'ne',
  onPaymentCollected,
}) => {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(appLanguage, { en, hi, bho, mai, ne }, 'CollectPaymentModal');
  const trData = (s?: string) => translateUserData(s || '', appLanguage);
  const trNum = (v: string | number) => localizeNumberString(v, appLanguage);
  const rsPrefix = appLanguage === 'en' ? 'Rs.' : 'रु';
  const fmtCur = (n: number) => `${rsPrefix} ${trNum((n || 0).toLocaleString())}`;
  const [amountStr, setAmountStr] = useState<string>('');
  const [paymentDate, setPaymentDate] = useState<string>(
    new Date().toISOString().split('T')[0]
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [notes, setNotes] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const { isSubmitting, runGuarded } = useDuplicateSubmitGuard();

  if (!isOpen) return null;

  const amount = parseFloat(amountStr) || 0;
  const currentBalance = customer.outstandingBalance;
  const remainingBalanceAfter = Math.max(0, currentBalance - amount);

  const handlePayFull = () => {
    playTapSound();
    setAmountStr(currentBalance.toString());
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (amount <= 0) {
      setError(p('Please enter payment amount', 'कृपया भुगतान राशि दर्ज करें', 'कृपया पइसा के रकम भरीं', 'कृपया भुगतान राशि दर्ज करू', 'कृपया भुक्तानी रकम प्रविष्ट गर्नुहोस्'));
      return;
    }

    void runGuarded(() => {
      try {
        const customTime = paymentDate ? new Date(paymentDate).getTime() : Date.now();
        const paymentRec = pasalStorage.collectCustomerPayment(
          customer.id,
          amount,
          paymentMethod,
          notes || 'Debt repayment',
          customer.shopId,
          customTime
        );
        pasalFirestoreSync.syncPaymentToCloud(paymentRec);
        const updatedCust = pasalStorage.getCustomerById(customer.id, customer.shopId);
        if (updatedCust) {
          pasalFirestoreSync.syncCustomerToCloud(updatedCust);
        }
        playSuccessSound();
        if (onPaymentCollected) onPaymentCollected();
        onClose();
      } catch (err: any) {
        setError(err?.message || p('Could not save payment', 'भुगतान दर्ज नहीं हो सका', 'भुगतान सेव ना हो सकल', 'भुगतान दर्ज नहि भ सकल', 'भुक्तानी दर्ता गर्न सकिएन'));
      }
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/60">
      <div className="w-full max-w-sm bg-white dark:bg-[#111B2E] rounded-2xl shadow-lg overflow-hidden border border-[#E4EAF2] dark:border-[#22314F]">
        {/* Header */}
        <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white p-4 border-b border-[#0E2654] dark:border-[#1E325C] flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            {customer.photoUrl ? (
              <LazyImage src={customer.photoUrl} alt={trData(customer.name)} className="w-9 h-9 rounded-xl object-cover border border-white/20 flex-shrink-0" />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 text-white font-black text-sm flex items-center justify-center flex-shrink-0">
                {(trData(customer.name) || customer.name).charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="font-extrabold text-sm leading-tight truncate">
                {p('Collect Credit Payment', 'उधार भुगतान वसूली', 'उधार वसूली / जमा', 'उधार भुगतान वसूली', 'उधारो भुक्तानी संकलन')}
              </h3>
              <p className="text-[11px] text-[#CBD8F5] font-medium truncate">
                {trData(customer.name)} {customer.mobile ? `(${trNum(customer.mobile)})` : ''}
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Balance Status Box */}
        <div className="p-4 bg-[#EFF4FF] dark:bg-[#162B52] border-b border-[#C7D7FE] dark:border-[#23417A] flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold text-[#155EEF] dark:text-[#93C5FD] uppercase">
              {p('Total Outstanding Credit', 'कुल बकाया उधार', 'कुल बाकी उधार', 'कुल बाकी उधार', 'हालको कुल बाँकी उधारो')}
            </p>
            <p className="text-xl font-black text-rose-700 dark:text-rose-400 tabular-nums">{fmtCur(currentBalance)}</p>
          </div>
          <button
            type="button"
            onClick={handlePayFull}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-extrabold text-xs cursor-pointer"
          >
            {p('Pay Full', 'पूरा चुकता', 'पूरा चुकता करीं', 'पूरा चुकता करू', 'पूरै चुक्ता')}
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-xs text-[#172B4D] dark:text-[#EFF4FB]">
          <div>
            <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
              {p('Amount Received', 'प्राप्त भुगतान राशि', 'मिलल पइसा के रकम', 'प्राप्त भुगतान राशि', 'प्राप्त भएको भुक्तानी रकम')} <span className="text-rose-600 dark:text-rose-400">*</span>
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-extrabold text-[#667085] dark:text-[#94A3B8]">{rsPrefix}</span>
              <input
                type="number"
                step="any"
                min="1"
                value={amountStr}
                onChange={(e) => {
                  setAmountStr(e.target.value);
                  setError(null);
                }}
                placeholder="0"
                autoFocus
                className="w-full min-h-[44px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl py-2.5 pl-9 pr-3 text-base font-black text-[#172B4D] dark:text-[#EFF4FB] tabular-nums focus:border-[#155EEF] dark:focus:border-[#3B82F6] outline-none"
              />
            </div>
          </div>

          {/* Payment Date in BS */}
          <div>
            <NepaliBSDatePicker
              label={p('Payment Date (B.S.):', 'भुगतान तिथि (वि.सं.):', 'भुगतान के तारीख (वि.सं.):', 'भुगतान तिथि (वि.सं.):', 'भुक्तानी मिति (वि.सं.):')}
              value={paymentDate}
              language={appLanguage}
              onChange={(iso) => setPaymentDate(iso)}
            />
          </div>

          {/* Payment Method Selector */}
          <div>
            <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1.5">
              {p('Payment Method', 'भुगतान का माध्यम', 'भुगतान के तरीका', 'भुगतानक माध्यम', 'भुक्तानी माध्यम')}
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {[
                { id: 'cash', label: p('Cash', 'नकद', 'नगद', 'नगद', 'नगद'), icon: Banknote },
                { id: 'esewa', label: 'eSewa', icon: Smartphone },
                { id: 'khalti', label: 'Khalti', icon: Wallet },
                { id: 'bank_transfer', label: p('Bank', 'बैंक', 'बैंक', 'बैंक', 'बैंक'), icon: CreditCard },
              ].map((m) => {
                const Icon = m.icon;
                const isSelected = paymentMethod === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setPaymentMethod(m.id as PaymentMethod);
                    }}
                    className={`min-h-[52px] py-2 px-1.5 rounded-xl border flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#EFF4FF] dark:bg-[#162B52] border-[#155EEF] dark:border-[#3B82F6] text-[#155EEF] dark:text-[#93C5FD] font-extrabold'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] border-[#E4EAF2] dark:border-[#22314F] text-[#667085] dark:text-[#94A3B8] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E]'
                    }`}
                  >
                    <Icon className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
                    <span className="text-[10px] leading-tight text-center truncate w-full">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dynamic Calculation Preview */}
          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-1.5 tabular-nums">
            <div className="flex items-center justify-between text-[#667085] dark:text-[#94A3B8] text-[11px]">
              <span>{p('Previous Due:', 'पिछला बकाया:', 'पहिलका बाकी:', 'पछिलका बाकी:', 'अघिल्लो बाँकी:')}</span>
              <span className="font-bold">{fmtCur(currentBalance)}</span>
            </div>
            <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400 font-bold text-[11px]">
              <span>{p('Paid Now:', 'अभी भुगतान:', 'अभी जमा भइल:', 'अखन जमा भेल:', 'प्राप्त रकम:')}</span>
              <span>− {fmtCur(amount)}</span>
            </div>
            <div className="pt-1.5 border-t border-[#D5DFEE] dark:border-[#293A5C] flex items-center justify-between font-extrabold text-xs">
              <span className="text-[#172B4D] dark:text-[#EFF4FB]">{p('Remaining Due:', 'शेष बकाया:', 'बाकी बचल रकम:', 'बाकी बचल राशि:', 'भुक्तानीपछिको बाँकी:')}</span>
              <span className={remainingBalanceAfter > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}>
                {fmtCur(remainingBalanceAfter)}
              </span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
              {p('Remarks / Note (Optional)', 'टिप्पणी / नोट (ऐच्छिक)', 'टिप्पणी / नोट (जरूरी नइखे)', 'टिप्पणी / नोट (ऐच्छिक)', 'कैफियत / नोट (ऐच्छिक)')}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={p('e.g. Partial payment', 'उदाहरण: आंशिक भुगतान', 'जइसे: थोड़ा पइसा जमा', 'जेना: आंशिक भुगतान', 'उदाहरण: आंशिक भुक्तानी')}
              className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2.5 text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
            />
          </div>

          {error && <p className="text-xs font-bold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 p-2 rounded-xl">{error}</p>}

          <div className="pt-2 flex items-center gap-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 min-h-[42px] py-2.5 px-4 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-extrabold text-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Check className="w-4 h-4 stroke-[3]" />
              <span>{p('Save Payment', 'भुगतान सुरक्षित करें', 'भुगतान सेव करीं', 'भुगतान सुरक्षित करू', 'भुक्तानी सुरक्षित गर्नुहोस्')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                onClose();
              }}
              className="min-h-[42px] py-2.5 px-4 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
            >
              {p('Cancel', 'रद्द', 'बंद करीं', 'रद्द', 'रद्द')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
