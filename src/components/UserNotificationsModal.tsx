/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Normal User Notification Inbox Modal
 * Displays official announcements, maintenance notices, app updates, and service notices
 * sent by the Super Admin (single-user or broadcast).
 */

import React from 'react';
import {
  X,
  Bell,
  Megaphone,
  Wrench,
  ArrowUpCircle,
  Info,
  ShieldAlert,
  CheckCheck,
} from 'lucide-react';
import { Language, UserNotificationRecord, UserNotificationType } from '../types';
import { formatKathmanduDateTime } from '../utils/kathmanduTime';
import { pick5 } from '../utils/i18nHelper';
import { playTapSound } from '../utils/audio';

interface UserNotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  notifications: UserNotificationRecord[];
  readIds: Set<string>;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
}

const TYPE_META: Record<
  UserNotificationType,
  { label: string; icon: React.ComponentType<{ className?: string }>; tone: string }
> = {
  announcement: {
    label: 'Announcement',
    icon: Megaphone,
    tone: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60',
  },
  maintenance: {
    label: 'Maintenance',
    icon: Wrench,
    tone: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
  },
  app_update: {
    label: 'App Update',
    icon: ArrowUpCircle,
    tone: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
  },
  service_info: {
    label: 'Service Info',
    icon: Info,
    tone: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60',
  },
  account_notice: {
    label: 'Account Notice',
    icon: ShieldAlert,
    tone: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
  },
};

export const UserNotificationsModal: React.FC<UserNotificationsModalProps> = ({
  isOpen,
  onClose,
  language,
  notifications,
  readIds,
  onMarkRead,
  onMarkAllRead,
}) => {
  if (!isOpen) return null;

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'UserNotificationsModal');

  const unreadCount = notifications.filter((n) => !readIds.has(n.id)).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-3 sm:p-4 select-none"
      role="dialog"
      aria-modal="true"
      onClick={() => {
        playTapSound();
        onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[85dvh] rounded-3xl bg-[#F7F9FC] dark:bg-[#0B1220] border border-[#DCE5F2] dark:border-[#22314F] shadow-2xl flex flex-col overflow-hidden"
      >
        <header className="px-4 py-3.5 bg-[#12316B] dark:bg-[#0F1B33] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="w-4.5 h-4.5 shrink-0" />
            <h2 className="text-sm font-bold truncate">
              {p('Notifications & Notices', 'सूचनाएं और घोषणाएं', 'सूचना आ घोषणा', 'सूचना आ घोषणा', 'सूचना र जानकारी')}
            </h2>
            {unreadCount > 0 && (
              <span className="px-2 py-0.5 rounded-lg bg-white/20 text-[11px] font-extrabold tabular-nums">
                {unreadCount}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onMarkAllRead();
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>{p('Mark Read', 'सभी पढ़ें', 'सब पढ़ल', 'सभ पढ़ल', 'सबै पढियो')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                playTapSound();
                onClose();
              }}
              className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
          {notifications.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2 bg-white dark:bg-[#111B2E] rounded-2xl border border-[#E4EAF2] dark:border-[#22314F]">
              <Bell className="w-8 h-8 text-[#94A3B8] mx-auto" />
              <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                {p('No announcements yet', 'अभी कोई सूचना नहीं है', 'अभी कवनो सूचना नइखे', 'अखन कोनो सूचना नहि अछि', 'अहिले कुनै सूचना छैन')}
              </p>
              <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
                {p(
                  'Important updates, maintenance notices, and account alerts will appear here.',
                  'महत्वपूर्ण अपडेट और सेवा सूचनाएं यहाँ दिखेंगी।',
                  'जरूरी अपडेट आ सूचना इहाँ दिखी।',
                  'महत्वपूर्ण अपडेट आ सूचना एतय देखायत।',
                  'महत्वपूर्ण अपडेट र सेवा जानकारी यहाँ देखिनेछन्।'
                )}
              </p>
            </div>
          ) : (
            notifications.map((item) => {
              const meta = TYPE_META[item.type] || TYPE_META.announcement;
              const Icon = meta.icon;
              const isUnread = !readIds.has(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    playTapSound();
                    onMarkRead(item.id);
                  }}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-colors cursor-pointer space-y-2 ${
                    isUnread
                      ? 'bg-white dark:bg-[#13203A] border-[#93C5FD] dark:border-[#2563EB]/60'
                      : 'bg-white/75 dark:bg-[#111B2E] border-[#E4EAF2] dark:border-[#22314F]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${meta.tone}`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{meta.label}</span>
                    </span>
                    <div className="flex items-center gap-1.5 text-[10px] text-[#667085] dark:text-[#94A3B8] tabular-nums">
                      {isUnread && (
                        <span className="w-2 h-2 rounded-full bg-[#155EEF]" aria-label="Unread" />
                      )}
                      <span>{formatKathmanduDateTime(item.createdAt)}</span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB]">
                      {item.title}
                    </h3>
                    <p className="text-[11px] text-[#475467] dark:text-[#CBD5E1] leading-relaxed whitespace-pre-line">
                      {item.message}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
