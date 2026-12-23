/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Ghaule Calendar — Offline Reminders & Notifications Manager
 * Schedules holy Ekadashi alerts, Purnima/Amavasya notifications,
 * Nepali festival reminders, and custom birthdays & events.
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
} from 'lucide-react';
import { Language } from '../types';
import {
  notificationEngine,
  AppReminder,
  NotificationSettings,
  ReminderCategory,
} from '../utils/notificationEngine';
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
  const [isAddingCustom, setIsAddingCustom] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState<string>('');
  const [newCategory] = useState<ReminderCategory>('festival');
  const [newMonth, setNewMonth] = useState<number>(7);
  const [newDay, setNewDay] = useState<number>(1);
  const [newTime, setNewTime] = useState<string>('07:00');
  const [newNotes, setNewNotes] = useState<string>('');

  if (!isOpen) return null;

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

  const handleAddReminder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      showToast(language === 'ne' ? 'कृपया शीर्षक लेख्नुहोस्' : 'Please enter reminder title');
      return;
    }

    playSuccessSound();
    notificationEngine.saveReminder({
      category: newCategory,
      titleNe: newTitle,
      titleEn: newTitle,
      notes: newNotes,
      bsMonth: newMonth,
      bsDay: newDay,
      timeStr: newTime,
      enabled: true,
    });

    setReminders(notificationEngine.getAllReminders());
    setIsAddingCustom(false);
    setNewTitle('');
    setNewNotes('');
    showToast(language === 'ne' ? 'नयाँ रिमाइन्डर थपियो!' : 'New reminder created!');
  };

  const handleDelete = (id: string) => {
    playTapSound();
    notificationEngine.deleteReminder(id);
    setReminders(notificationEngine.getAllReminders());
    showToast(language === 'ne' ? 'रिमाइन्डर हटाइयो' : 'Reminder deleted');
  };

  const handleToggle = (id: string) => {
    playTapSound();
    notificationEngine.toggleReminder(id);
    setReminders(notificationEngine.getAllReminders());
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
                {language === 'ne' ? 'पर्व तथा तिथि स्मरण (Reminders)' : 'Calendar & Festival Reminders'}
              </h3>
              <p className="text-[11px] text-[#CBD8F5]">
                {language === 'ne'
                  ? 'एकादशी, पूर्णिमा, चाडपर्व तथा व्यक्तिगत सूचना'
                  : 'Ekadashi, Purnima, Festivals & Custom Alerts'}
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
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
                {language === 'ne' ? 'डिभाइस सूचना अनुमति' : 'Device Notifications'}
              </div>
              <div className="text-[11px] text-[#667085] dark:text-[#CBD8F5] mt-0.5">
                {language === 'ne'
                  ? 'समयमा रिमाइन्डर प्राप्त गर्न अनुमति आवश्यक छ।'
                  : 'Enable system notifications for timely alerts.'}
              </div>
            </div>
            <button
              onClick={handleRequestPermission}
              className="py-2 px-3 min-h-[36px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-[11px] transition flex-shrink-0 cursor-pointer"
            >
              {language === 'ne' ? 'अनुमति दिनुहोस्' : 'Enable'}
            </button>
          </div>

          {/* Automated Toggle Switches */}
          <div className="space-y-2">
            <h4 className="font-bold text-[#667085] dark:text-[#94A3B8] text-[11px] uppercase tracking-wider">
              {language === 'ne' ? 'स्वतः सूचना प्रकार' : 'Automated Alerts'}
            </h4>
            <div className="border border-[#E4EAF2] dark:border-[#22314F] rounded-xl divide-y divide-[#E4EAF2] dark:divide-[#22314F] overflow-hidden bg-[#F7F9FC] dark:bg-[#17243D]">
              <div
                onClick={() => handleToggleSetting('ekadashiAlerts')}
                className="p-3 flex items-center justify-between cursor-pointer hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E]"
              >
                <div>
                  <div className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {language === 'ne' ? 'हरि वासर एकादशी व्रत' : 'Holy Ekadashi Vrat Alerts'}
                  </div>
                  <div className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                    {language === 'ne' ? 'वर्षभरिका सबै २४ एकादशीको अघिल्लो साँझ सूचना' : 'Alert on every sacred Ekadashi'}
                  </div>
                </div>
                {settings.ekadashiAlerts ? (
                  <ToggleRight className="w-6 h-6 text-[#155EEF] dark:text-[#93C5FD]" />
                ) : (
                  <ToggleLeft className="w-6 h-6 text-[#667085] dark:text-[#94A3B8]" />
                )}
              </div>

              <div
                onClick={() => handleToggleSetting('purnimaAlerts')}
                className="p-3 flex items-center justify-between cursor-pointer hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E]"
              >
                <div>
                  <div className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {language === 'ne' ? 'पूर्णिमा (पूर्ण चन्द्र व्रत)' : 'Purnima (Full Moon) Alerts'}
                  </div>
                  <div className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                    {language === 'ne' ? 'सत्यनारायण पूजा तथा दान पुण्य' : 'Sacred Purnima observances'}
                  </div>
                </div>
                {settings.purnimaAlerts ? (
                  <ToggleRight className="w-6 h-6 text-[#155EEF] dark:text-[#93C5FD]" />
                ) : (
                  <ToggleLeft className="w-6 h-6 text-[#667085] dark:text-[#94A3B8]" />
                )}
              </div>

              <div
                onClick={() => handleToggleSetting('amavasyaAlerts')}
                className="p-3 flex items-center justify-between cursor-pointer hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E]"
              >
                <div>
                  <div className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {language === 'ne' ? 'औंसी (दर्श अमावस्या)' : 'Amavasya (New Moon / Aunsi) Alerts'}
                  </div>
                  <div className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                    {language === 'ne' ? 'पितृ तर्पण तथा श्राद्ध' : 'Ancestral pitri tarpana'}
                  </div>
                </div>
                {settings.amavasyaAlerts ? (
                  <ToggleRight className="w-6 h-6 text-[#155EEF] dark:text-[#93C5FD]" />
                ) : (
                  <ToggleLeft className="w-6 h-6 text-[#667085] dark:text-[#94A3B8]" />
                )}
              </div>

              <div
                onClick={() => handleToggleSetting('festivalAlerts')}
                className="p-3 flex items-center justify-between cursor-pointer hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E]"
              >
                <div>
                  <div className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {language === 'ne' ? 'राष्ट्रिय चाडपर्व (दशैं, तिहार, छठ)' : 'Major Festivals (Dashain, Tihar, Chhath)'}
                  </div>
                  <div className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                    {language === 'ne' ? 'महत्वपूर्ण राष्ट्रिय तथा सांस्कृतिक पर्व' : 'Major national Nepali festivals'}
                  </div>
                </div>
                {settings.festivalAlerts ? (
                  <ToggleRight className="w-6 h-6 text-[#155EEF] dark:text-[#93C5FD]" />
                ) : (
                  <ToggleLeft className="w-6 h-6 text-[#667085] dark:text-[#94A3B8]" />
                )}
              </div>
            </div>
          </div>

          {/* Custom Reminders List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-[#667085] dark:text-[#94A3B8] text-[11px] uppercase tracking-wider tabular-nums">
                {language === 'ne' ? 'व्यक्तिगत रिमाइन्डर' : 'Custom Reminders'} ({reminders.length})
              </h4>
              <button
                onClick={() => setIsAddingCustom(!isAddingCustom)}
                className="text-[#155EEF] dark:text-[#93C5FD] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{language === 'ne' ? 'नयाँ थप्नुहोस्' : 'Add New'}</span>
              </button>
            </div>

            {/* Add Custom Form */}
            {isAddingCustom && (
              <form
                onSubmit={handleAddReminder}
                className="p-3.5 bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl space-y-2.5"
              >
                <div>
                  <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                    {language === 'ne' ? 'शीर्षक / पर्वको नाम' : 'Title / Event Name'}
                  </label>
                  <input
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. मामाको जन्मदिन / ऋण किस्ता तिर्ने दिन"
                    className="w-full px-3 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                      {language === 'ne' ? 'नेपाली महिना' : 'Month'}
                    </label>
                    <select
                      value={newMonth}
                      onChange={(e) => setNewMonth(Number(e.target.value))}
                      className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none"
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
                      {language === 'ne' ? 'गते (Day)' : 'Day'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={newDay}
                      onChange={(e) => setNewDay(Number(e.target.value))}
                      className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                      {language === 'ne' ? 'समय (Time)' : 'Time'}
                    </label>
                    <input
                      type="time"
                      value={newTime}
                      onChange={(e) => setNewTime(e.target.value)}
                      className="w-full px-2 py-2 bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsAddingCustom(false)}
                    className="px-3 py-2 min-h-[36px] rounded-xl border border-[#E4EAF2] dark:border-[#22314F] bg-white dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 min-h-[36px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] text-white font-bold cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            {/* List */}
            {reminders.length === 0 ? (
              <div className="p-4 bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl text-center text-[#667085] dark:text-[#94A3B8]">
                {language === 'ne'
                  ? 'अहिलेसम्म कुनै व्यक्तिगत रिमाइन्डर थपिएको छैन।'
                  : 'No custom reminders added yet.'}
              </div>
            ) : (
              <div className="space-y-1.5">
                {reminders.map((r) => (
                  <div
                    key={r.id}
                    className="p-3 bg-white dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] rounded-xl flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">{r.titleNe}</div>
                      <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] flex items-center gap-2 mt-0.5 tabular-nums">
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          {r.bsMonth} महिना {r.bsDay} गते
                        </span>
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {r.timeStr}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleToggle(r.id)}
                        className={`text-xs font-bold px-2.5 py-1 rounded-lg cursor-pointer ${
                          r.enabled
                            ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A]'
                            : 'bg-[#F7F9FC] dark:bg-[#111B2E] text-[#667085] dark:text-[#94A3B8] border border-[#E4EAF2] dark:border-[#22314F]'
                        }`}
                      >
                        {r.enabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        onClick={() => handleDelete(r.id)}
                        className="p-1.5 text-[#667085] dark:text-[#94A3B8] hover:text-rose-600 transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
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
