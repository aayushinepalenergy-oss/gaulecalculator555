/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Ghaule Calculator — Offline & Scheduled Reminders Manager
 * Schedules Hisab reminders, Customer Payment reminders (verified against live due records),
 * festival alerts, and custom AD/BS recurring reminders.
 */

import React, { useState } from 'react';
import {
  X,
  BellRing,
  Plus,
  Trash2,
  Calendar,
  Clock,
  ToggleLeft,
  ToggleRight,
  Edit3,
  AlarmClock,
  CheckCircle2,
} from 'lucide-react';
import { Language } from '../types';
import {
  notificationEngine,
  AppReminder,
  NotificationSettings,
  ReminderCategory,
  ReminderDateType,
  ReminderRepeat,
} from '../utils/notificationEngine';
import { registerFcmTokenForUser } from '../firebase/fcmManager';
import { authManager } from '../utils/authManager';
import { playTapSound, playSuccessSound } from '../utils/audio';

interface RemindersModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  showToast: (msg: string) => void;
}

export const RemindersModal: React.FC<RemindersModalProps> = ({
  isOpen,
  onClose,
  language,
  showToast,
}) => {
  const [settings, setSettings] = useState<NotificationSettings>(() =>
    notificationEngine.getSettings()
  );
  const [reminders, setReminders] = useState<AppReminder[]>(() =>
    notificationEngine.getAllReminders()
  );
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [title, setTitle] = useState<string>('');
  const [category, setCategory] = useState<ReminderCategory>('hisab');
  const [dateType, setDateType] = useState<ReminderDateType>('AD');
  const [adDate, setAdDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [bsMonth, setBsMonth] = useState<number>(1);
  const [bsDay, setBsDay] = useState<number>(1);
  const [timeStr, setTimeStr] = useState<string>('09:00');
  const [leadMinutes, setLeadMinutes] = useState<number>(0);
  const [repeat, setRepeat] = useState<ReminderRepeat>('none');
  const [customerName, setCustomerName] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  if (!isOpen) return null;

  const refreshReminders = () => {
    setReminders(notificationEngine.getAllReminders());
  };

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setCategory('hisab');
    setDateType('AD');
    setAdDate(new Date().toISOString().slice(0, 10));
    setBsMonth(1);
    setBsDay(1);
    setTimeStr('09:00');
    setLeadMinutes(0);
    setRepeat('none');
    setCustomerName('');
    setNotes('');
  };

  const handleToggleSetting = (key: keyof NotificationSettings) => {
    playTapSound();
    const updated = { ...settings, [key]: !settings[key] };
    setSettings(updated);
    notificationEngine.saveSettings(updated);
    showToast(language === 'ne' ? 'सेटिङ्स सुरक्षित भयो' : 'Settings updated');
  };

  const handleRequestPermission = async () => {
    playTapSound();
    const perm = await notificationEngine.requestPermission();
    const activeUser = authManager.getCurrentUser();
    if (perm === 'granted' && activeUser && !activeUser.isGuest) {
      await registerFcmTokenForUser(activeUser.uid, { requestPermission: false }).catch(() => {});
    }
    if (perm === 'granted') {
      playSuccessSound();
      showToast(language === 'ne' ? 'सूचना अनुमति प्राप्त भयो!' : 'Notification permission granted!');
    } else if (perm === 'unsupported') {
      playSuccessSound();
      showToast(
        language === 'ne'
          ? 'इन-एप र एन्ड्रोइड रिमाइन्डर सूचना सक्रिय छ!'
          : 'In-app & Android reminder alerts enabled!'
      );
    } else {
      showToast(
        language === 'ne'
          ? 'सूचना अनुमति अस्वीकृत — इन-एप रिमाइन्डर सक्रिय छ।'
          : 'Browser notifications blocked — using in-app alerts.'
      );
    }
  };

  const startEdit = (r: AppReminder) => {
    playTapSound();
    setEditingId(r.id);
    setTitle(r.titleEn || r.titleNe || '');
    setCategory(r.category || 'custom');
    setDateType(r.dateType || (r.adDate ? 'AD' : 'BS'));
    setAdDate(r.adDate || new Date().toISOString().slice(0, 10));
    setBsMonth(r.bsMonth || 1);
    setBsDay(r.bsDay || 1);
    setTimeStr(r.timeStr || '09:00');
    setLeadMinutes(Number(r.leadMinutes || 0));
    setRepeat(r.repeat || 'none');
    setCustomerName(r.customerName || '');
    setNotes(r.notes || '');
    setIsFormOpen(true);
  };

  const handleSaveReminder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast(language === 'ne' ? 'कृपया शीर्षक लेख्नुहोस्' : 'Please enter reminder title');
      return;
    }

    playSuccessSound();
    const payload = {
      category,
      titleNe: title.trim(),
      titleEn: title.trim(),
      notes: notes.trim(),
      dateType,
      adDate: dateType === 'AD' ? adDate : undefined,
      bsMonth: dateType === 'BS' ? bsMonth : 1,
      bsDay: dateType === 'BS' ? bsDay : 1,
      timeStr,
      leadMinutes,
      repeat,
      customerName: customerName.trim() || undefined,
      reminderModule:
        category === 'invoice'
          ? ('invoice_maker' as const)
          : category === 'payment' || category === 'hisab'
          ? ('khata' as const)
          : ('tools' as const),
      completed: false,
      completedAt: null,
      enabled: true,
    };

    if (editingId) {
      notificationEngine.updateReminder(editingId, payload);
      showToast(language === 'ne' ? 'रिमाइन्डर अपडेट भयो!' : 'Reminder updated!');
    } else {
      notificationEngine.saveReminder(payload);
      showToast(language === 'ne' ? 'नयाँ रिमाइन्डर थपियो!' : 'New reminder created!');
    }

    refreshReminders();
    setIsFormOpen(false);
    resetForm();
  };

  const handleDelete = (id: string) => {
    playTapSound();
    notificationEngine.deleteReminder(id);
    refreshReminders();
    showToast(language === 'ne' ? 'रिमाइन्डर हटाइयो' : 'Reminder deleted');
  };

  const handleToggle = (id: string) => {
    playTapSound();
    notificationEngine.toggleReminder(id);
    refreshReminders();
  };

  const handleSnooze = (id: string, minutes: number) => {
    playTapSound();
    notificationEngine.snoozeReminder(id, minutes);
    refreshReminders();
    showToast(
      minutes >= 1440
        ? language === 'ne'
          ? '१ दिनको लागि स्नुज गरियो'
          : 'Snoozed for 1 day'
        : language === 'ne'
        ? '१ घण्टाको लागि स्नुज गरियो'
        : 'Snoozed for 1 hour'
    );
  };

  const handleMarkCompleted = (id: string) => {
    playSuccessSound();
    notificationEngine.markReminderCompleted(id);
    refreshReminders();
    showToast(language === 'ne' ? 'रिमाइन्डर पूरा भयो' : 'Marked as completed');
  };

  const formatRepeatLabel = (rep?: ReminderRepeat) => {
    if (!rep || rep === 'none') return language === 'ne' ? 'एक पटक' : 'Once';
    if (rep === 'daily') return language === 'ne' ? 'दैनिक' : 'Daily';
    if (rep === 'weekly') return language === 'ne' ? 'साप्ताहिक' : 'Weekly';
    if (rep === 'yearly') return language === 'ne' ? 'वार्षिक' : 'Yearly';
    return language === 'ne' ? 'मासिक' : 'Monthly';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
      <div className="w-full max-w-md max-h-[90vh] bg-white dark:bg-[#111B2E] rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB]">
        {/* Header */}
        <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white p-5 flex items-center justify-between border-b border-[#0E2654] dark:border-[#1E325C]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 text-white flex items-center justify-center border border-white/25">
              <BellRing className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-base leading-tight">
                {language === 'ne' ? 'रिमाइन्डर र समय तालिका' : 'Reminders & Schedules'}
              </h3>
              <p className="text-[11px] text-[#CBD8F5]">
                {language === 'ne'
                  ? 'हिसाब, भुक्तानी, पर्व र व्यक्तिगत रिमाइन्डर'
                  : 'Hisab, Payment Due Dates, Festivals & Custom Alerts'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onClose();
            }}
            aria-label="Close reminders"
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Permission Card */}
          <div className="p-3 bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] rounded-xl flex items-center justify-between gap-3">
            <div>
              <div className="font-bold text-[#155EEF] dark:text-[#93C5FD]">
                {language === 'ne' ? 'डिभाइस सूचना अनुमति' : 'Device & Push Notifications'}
              </div>
              <div className="text-[11px] text-[#667085] dark:text-[#CBD8F5] mt-0.5">
                {language === 'ne'
                  ? 'समयमा रिमाइन्डर प्राप्त गर्न अनुमति दिनुहोस्।'
                  : 'Enable system notifications for timely alerts.'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleRequestPermission}
              className="py-2 px-3 min-h-[36px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-[11px] transition flex-shrink-0 cursor-pointer"
            >
              {language === 'ne' ? 'अनुमति दिनुहोस्' : 'Enable'}
            </button>
          </div>

          {/* Automated Toggle Switches */}
          <div className="space-y-2">
            <h4 className="font-bold text-[#667085] dark:text-[#94A3B8] text-[11px] uppercase tracking-wider">
              {language === 'ne' ? 'स्वतः पर्व सूचना' : 'Automated Calendar Alerts'}
            </h4>
            <div className="border border-[#E4EAF2] dark:border-[#22314F] rounded-xl divide-y divide-[#E4EAF2] dark:divide-[#22314F] overflow-hidden bg-[#F7F9FC] dark:bg-[#17243D]">
              {(
                [
                  {
                    key: 'ekadashiAlerts' as const,
                    title: language === 'ne' ? 'हरि वासर एकादशी व्रत' : 'Holy Ekadashi Vrat Alerts',
                    sub: language === 'ne' ? 'वर्षभरिका सबै एकादशीको सूचना' : 'Alert on every sacred Ekadashi',
                  },
                  {
                    key: 'purnimaAlerts' as const,
                    title: language === 'ne' ? 'पूर्णिमा (पूर्ण चन्द्र व्रत)' : 'Purnima (Full Moon) Alerts',
                    sub: language === 'ne' ? 'सत्यनारायण पूजा तथा दान पुण्य' : 'Sacred Purnima observances',
                  },
                  {
                    key: 'amavasyaAlerts' as const,
                    title: language === 'ne' ? 'औंसी (दर्श अमावस्या)' : 'Amavasya (New Moon / Aunsi)',
                    sub: language === 'ne' ? 'पितृ तर्पण तथा श्राद्ध' : 'Ancestral pitri tarpana',
                  },
                  {
                    key: 'festivalAlerts' as const,
                    title:
                      language === 'ne'
                        ? 'राष्ट्रिय चाडपर्व (दशैं, तिहार, छठ)'
                        : 'Major Festivals (Dashain, Tihar, Chhath)',
                    sub: language === 'ne' ? 'महत्वपूर्ण राष्ट्रिय पर्व' : 'Major national Nepali festivals',
                  },
                ] as const
              ).map((item) => (
                <div
                  key={item.key}
                  onClick={() => handleToggleSetting(item.key)}
                  className="p-3 flex items-center justify-between cursor-pointer hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E]"
                >
                  <div>
                    <div className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">{item.title}</div>
                    <div className="text-[10px] text-[#667085] dark:text-[#94A3B8]">{item.sub}</div>
                  </div>
                  {settings[item.key] ? (
                    <ToggleRight className="w-6 h-6 text-[#155EEF] dark:text-[#93C5FD]" />
                  ) : (
                    <ToggleLeft className="w-6 h-6 text-[#667085] dark:text-[#94A3B8]" />
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Custom / Hisab / Payment Reminders List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-[#667085] dark:text-[#94A3B8] text-[11px] uppercase tracking-wider tabular-nums">
                {language === 'ne' ? 'रिमाइन्डर सूची' : 'Saved Reminders'} ({reminders.length})
              </h4>
              <button
                type="button"
                data-testid="add-reminder-toggle"
                onClick={() => {
                  if (isFormOpen) {
                    setIsFormOpen(false);
                    resetForm();
                  } else {
                    resetForm();
                    setIsFormOpen(true);
                  }
                }}
                className="text-[#155EEF] dark:text-[#93C5FD] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isFormOpen ? 'Close Form' : language === 'ne' ? 'नयाँ थप्नुहोस्' : 'Add New'}</span>
              </button>
            </div>

            {isFormOpen && (
              <form
                onSubmit={handleSaveReminder}
                className="p-3.5 bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl space-y-2.5"
              >
                <div>
                  <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                    {language === 'ne' ? 'रिमाइन्डर प्रकार' : 'Reminder Type'}
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ReminderCategory)}
                    className="w-full px-2.5 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                  >
                    <option value="hisab">Hisab Reminder</option>
                    <option value="payment">Payment Due Reminder (Due-Verified)</option>
                    <option value="invoice">Invoice Reminder (Due-Verified)</option>
                    <option value="custom">Custom Event / Task</option>
                    <option value="festival">Festival / Tithi</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                    {language === 'ne' ? 'शीर्षक' : 'Reminder Title'}
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Collect milk payment / Monthly stock check"
                    className="w-full px-3 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF]"
                  />
                </div>

                {(category === 'payment' || category === 'hisab' || category === 'invoice') && (
                  <div>
                    <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                      {language === 'ne' ? 'ग्राहकको नाम (ऐच्छिक)' : 'Customer Name (optional)'}
                    </label>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="e.g. Hari Sharma"
                      className="w-full px-3 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                      {language === 'ne' ? 'पात्रो (AD / BS)' : 'Calendar Type'}
                    </label>
                    <select
                      value={dateType}
                      onChange={(e) => setDateType(e.target.value as ReminderDateType)}
                      className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                    >
                      <option value="AD">AD Date</option>
                      <option value="BS">Nepali BS Date</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                      {language === 'ne' ? 'दोहोरिने (Repeat)' : 'Repeat'}
                    </label>
                    <select
                      value={repeat}
                      onChange={(e) => setRepeat(e.target.value as ReminderRepeat)}
                      className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                    >
                      <option value="none">Once (No Repeat)</option>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </div>
                </div>

                {dateType === 'AD' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                        {language === 'ne' ? 'तारीख (AD)' : 'Date (AD)'}
                      </label>
                      <input
                        type="date"
                        value={adDate}
                        onChange={(e) => setAdDate(e.target.value)}
                        className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                        {language === 'ne' ? 'समय' : 'Time'}
                      </label>
                      <input
                        type="time"
                        value={timeStr}
                        onChange={(e) => setTimeStr(e.target.value)}
                        className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                        {language === 'ne' ? 'नेपाली महिना' : 'BS Month'}
                      </label>
                      <select
                        value={bsMonth}
                        onChange={(e) => setBsMonth(Number(e.target.value))}
                        className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                      >
                        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                          <option key={m} value={m}>
                            {m} महिना
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                        {language === 'ne' ? 'गते' : 'BS Day'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={32}
                        value={bsDay}
                        onChange={(e) => setBsDay(Number(e.target.value))}
                        className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                        {language === 'ne' ? 'समय' : 'Time'}
                      </label>
                      <input
                        type="time"
                        value={timeStr}
                        onChange={(e) => setTimeStr(e.target.value)}
                        className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                    {language === 'ne' ? 'म्याद अघि सम्झाउने (Lead Time)' : 'Reminder Before Due Date'}
                  </label>
                  <select
                    value={leadMinutes}
                    onChange={(e) => setLeadMinutes(Number(e.target.value))}
                    className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                  >
                    <option value={0}>At scheduled time</option>
                    <option value={15}>15 minutes before</option>
                    <option value={60}>1 hour before</option>
                    <option value={1440}>1 day before</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                    {language === 'ne' ? 'नोट (ऐच्छिक)' : 'Notes (optional)'}
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional details"
                    className="w-full px-3 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsFormOpen(false);
                      resetForm();
                    }}
                    className="px-3 py-2 min-h-[36px] rounded-xl border border-[#E4EAF2] dark:border-[#22314F] bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 min-h-[36px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] text-white font-bold cursor-pointer"
                  >
                    {editingId ? 'Update' : 'Save'}
                  </button>
                </div>
              </form>
            )}

            {/* List */}
            {reminders.length === 0 ? (
              <div className="p-4 bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-center text-[#667085] dark:text-[#94A3B8]">
                {language === 'ne'
                  ? 'अहिलेसम्म कुनै रिमाइन्डर थपिएको छैन।'
                  : 'No reminders added yet.'}
              </div>
            ) : (
              <div className="space-y-1.5">
                {reminders.map((r) => (
                  <div
                    key={r.id}
                    className="p-3 bg-white dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div
                            className={`font-bold truncate ${
                              r.completed
                                ? 'line-through text-[#667085] dark:text-[#94A3B8]'
                                : 'text-[#172B4D] dark:text-[#EFF4FB]'
                            }`}
                          >
                            {r.titleEn || r.titleNe}
                          </div>
                          {r.completed && (
                            <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 shrink-0">
                              Completed
                            </span>
                          )}
                        </div>
                        {r.customerName && (
                          <div className="text-[10px] text-[#155EEF] dark:text-[#93C5FD] font-semibold">
                            {r.customerName}
                          </div>
                        )}
                        <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] flex flex-wrap items-center gap-2 mt-0.5 tabular-nums">
                          <span className="flex items-center gap-1">
                            <Calendar className="w-3 h-3" />
                            {r.dateType === 'AD' && r.adDate
                              ? r.adDate
                              : `${r.bsMonth} महिना ${r.bsDay} गते`}
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {r.timeStr}
                          </span>
                          <span>• {formatRepeatLabel(r.repeat)}</span>
                          {r.leadMinutes && r.leadMinutes > 0 && (
                            <span>• Early {r.leadMinutes >= 1440 ? '1d' : r.leadMinutes >= 60 ? '1h' : `${r.leadMinutes}m`}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggle(r.id)}
                          className={`text-[11px] font-bold px-2 py-1 rounded-lg cursor-pointer ${
                            r.enabled
                              ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A]'
                              : 'bg-[#F7F9FC] dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] border border-[#E4EAF2] dark:border-[#22314F]'
                          }`}
                        >
                          {r.enabled ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(r)}
                          aria-label="Edit reminder"
                          className="p-1.5 text-[#667085] dark:text-[#94A3B8] hover:text-[#155EEF] transition cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(r.id)}
                          aria-label="Delete reminder"
                          className="p-1.5 text-[#667085] dark:text-[#94A3B8] hover:text-rose-600 transition cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[#E4EAF2]/60 dark:border-[#22314F]/60">
                      <div className="flex items-center gap-1.5">
                        <AlarmClock className="w-3 h-3 text-[#667085] dark:text-[#94A3B8]" />
                        <span className="text-[10px] text-[#667085] dark:text-[#94A3B8]">Snooze:</span>
                        <button
                          type="button"
                          onClick={() => handleSnooze(r.id, 60)}
                          className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#F7F9FC] dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] cursor-pointer"
                        >
                          +1 Hour
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSnooze(r.id, 1440)}
                          className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#F7F9FC] dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] cursor-pointer"
                        >
                          +1 Day
                        </button>
                      </div>

                      {!r.completed && (
                        <button
                          type="button"
                          data-testid={`complete-reminder-${r.id}`}
                          onClick={() => handleMarkCompleted(r.id)}
                          className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Mark as Completed</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-3.5 bg-[#F7F9FC] dark:bg-[#17243D] border-t border-[#E4EAF2] dark:border-[#22314F] flex justify-end">
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="py-2 px-5 min-h-[38px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] text-white font-bold text-xs active:scale-95 transition cursor-pointer"
          >
            {language === 'ne' ? 'बन्द गर्नुहोस्' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
