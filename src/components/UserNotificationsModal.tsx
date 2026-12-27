/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Complete Simple Unified Notifications Screen
 *
 * Strictly ONE screen titled "Notifications" showing ALL notification types together
 * in ONE SINGLE CHRONOLOGICAL LIST (newest first), with NO tabs, filters, or sections.
 * Basic actions only: Mark All as Read, Clear All, Delete One, and Open Notification.
 */

import React, { useState } from 'react';
import {
  X,
  Bell,
  MessageSquare,
  CheckCircle2,
  Receipt,
  CalendarClock,
  Wallet,
  ShieldAlert,
  Sparkles,
  Megaphone,
  BarChart3,
  CheckCheck,
  Trash2,
} from 'lucide-react';
import {
  Language,
  UnifiedNotificationItem,
  UnifiedNotificationType,
} from '../types';
import { formatKathmanduDateTime } from '../utils/kathmanduTime';
import { pick5 } from '../utils/i18nHelper';
import { playTapSound } from '../utils/audio';

interface UserNotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  notifications: UnifiedNotificationItem[];
  onOpenNotification: (item: UnifiedNotificationItem) => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onDeleteOne: (notificationId: string) => void;
}

function getNotificationIconMeta(type: UnifiedNotificationType): {
  icon: React.ComponentType<{ className?: string }>;
  iconBg: string;
} {
  switch (type) {
    case 'admin_support_reply':
    case 'support_resolved':
    case 'support_reply':
    case 'support_status':
      return {
        icon: CheckCircle2,
        iconBg: 'bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300',
      };
    case 'support_chat_message':
    case 'support_message_received':
    case 'support_conversation_updated':
      return {
        icon: MessageSquare,
        iconBg: 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300',
      };
    case 'invoice_reminder':
    case 'invoice_created':
    case 'invoice_updated':
      return {
        icon: Receipt,
        iconBg: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300',
      };
    case 'hisab_reminder':
    case 'hisab_saved':
    case 'hisab_updated':
      return {
        icon: CalendarClock,
        iconBg: 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300',
      };
    case 'payment_due_reminder':
    case 'payment_reminder':
    case 'due_date_reminder':
    case 'pending_payment_reminder':
      return {
        icon: Wallet,
        iconBg: 'bg-orange-100 text-orange-700 dark:bg-orange-950/70 dark:text-orange-300',
      };
    case 'new_app_update':
    case 'new_version':
    case 'app_update':
      return {
        icon: Sparkles,
        iconBg: 'bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
      };
    case 'new_features':
    case 'new_feature':
    case 'new_calculator':
      return {
        icon: Sparkles,
        iconBg: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
      };
    case 'admin_important_message':
    case 'important_notice':
    case 'service_info':
    case 'account_notice':
      return {
        icon: ShieldAlert,
        iconBg: 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300',
      };
    case 'daily_summary':
      return {
        icon: BarChart3,
        iconBg: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950/70 dark:text-cyan-300',
      };
    case 'official_announcement':
    case 'maintenance':
    case 'announcement':
    default:
      return {
        icon: Megaphone,
        iconBg: 'bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300',
      };
  }
}

export const UserNotificationsModal: React.FC<UserNotificationsModalProps> = ({
  isOpen,
  onClose,
  language,
  notifications,
  onOpenNotification,
  onMarkAllRead,
  onClearAll,
  onDeleteOne,
}) => {
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  if (!isOpen) return null;

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'UserNotificationsModal');

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-3 sm:p-4 select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Notifications"
      data-testid="notifications-modal"
      onClick={() => {
        playTapSound();
        setConfirmClearAll(false);
        onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[86dvh] rounded-3xl bg-[#F7F9FC] dark:bg-[#0B1220] border border-[#DCE5F2] dark:border-[#22314F] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Single Header: "Notifications" */}
        <header className="px-4 py-3.5 bg-[#12316B] dark:bg-[#0F1B33] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="w-4.5 h-4.5 shrink-0" />
            <h2 className="text-sm font-extrabold truncate">Notifications</h2>
            {unreadCount > 0 && (
              <span
                data-testid="notifications-unread-badge"
                className="px-2 py-0.5 rounded-lg bg-white/20 text-[11px] font-extrabold tabular-nums"
              >
                {unreadCount}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              playTapSound();
              setConfirmClearAll(false);
              onClose();
            }}
            className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer"
            aria-label="Close Notifications"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </header>

        {/* Simple Action Bar: Mark All as Read & Clear All */}
        {notifications.length > 0 && (
          <div className="px-3.5 py-2.5 bg-white/80 dark:bg-[#0F182B] border-b border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              disabled={unreadCount === 0}
              data-testid="notifications-mark-all-read-btn"
              onClick={() => {
                playTapSound();
                onMarkAllRead();
              }}
              className="px-2.5 py-1.5 rounded-xl bg-[#EAF2FF] dark:bg-[#162748] text-[#155EEF] dark:text-[#7BA5FF] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-default"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>
                {p('Mark All as Read', 'सभी पढ़ें', 'सब पढ़ल', 'सभ पढ़ल', 'सबै पढियो')}
              </span>
            </button>

            {confirmClearAll ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="notifications-confirm-clear-all-btn"
                  onClick={() => {
                    playTapSound();
                    setConfirmClearAll(false);
                    onClearAll();
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                >
                  {p('Confirm Clear', 'हटाएं', 'हटाईं', 'हटाऊ', 'हटाउनुहोस्')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setConfirmClearAll(false);
                  }}
                  className="px-2 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-[#18243A] dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                >
                  {p('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="notifications-clear-all-btn"
                onClick={() => {
                  playTapSound();
                  setConfirmClearAll(true);
                }}
                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{p('Clear All', 'सभी हटाएं', 'सब हटाईं', 'सभ हटाऊ', 'सबै हटाउनुहोस्')}</span>
              </button>
            )}
          </div>
        )}

        {/* Single Chronological List (Newest First — No Tabs, Filters, or Sections) */}
        <div
          data-testid="notifications-single-list"
          className="flex-1 overflow-y-auto p-3.5 space-y-2.5"
        >
          {notifications.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2 bg-white dark:bg-[#111B2E] rounded-2xl border border-[#E4EAF2] dark:border-[#22314F]">
              <Bell className="w-8 h-8 text-[#94A3B8] mx-auto" />
              <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                {p('No notifications yet', 'अभी कोई सूचना नहीं है', 'अभी कवनो सूचना नइखे', 'अखन कोनो सूचना नहि अछि', 'अहिले कुनै सूचना छैन')}
              </p>
              <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
                {p(
                  'Support replies, payment & hisab reminders, updates, and official announcements appear here.',
                  'सपोर्ट उत्तर, पेमेंट और हिसाब रिमाइंडर, अपडेट और आधिकारिक घोषणाएं यहाँ दिखेंगी।',
                  'सपोर्ट जवाब, पेमेंट आ हिसाब रिमाइंडर, अपडेट आ सूचना इहाँ दिखी।',
                  'सपोर्ट उत्तर, पेमेंट आ हिसाब रिमाइंडर, अपडेट आ सूचना एतय देखायत।',
                  'सपोर्ट जवाफ, भुक्तानी र हिसाब रिमाइन्डर, अपडेट र आधिकारिक सूचना यहाँ देखिनेछन्।'
                )}
              </p>
            </div>
          ) : (
            notifications.map((item) => {
              const meta = getNotificationIconMeta(item.type);
              const Icon = meta.icon;
              const isUnread = !item.isRead;
              return (
                <div
                  key={item.notificationId}
                  role="button"
                  tabIndex={0}
                  data-testid={`notification-row-${item.notificationId}`}
                  onClick={() => {
                    playTapSound();
                    onOpenNotification(item);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      playTapSound();
                      onOpenNotification(item);
                    }
                  }}
                  className={`w-full text-left p-3 rounded-2xl border transition-colors cursor-pointer flex items-start gap-2.5 ${
                    isUnread
                      ? 'bg-white dark:bg-[#13203A] border-[#93C5FD] dark:border-[#2563EB]/60 shadow-xs'
                      : 'bg-white/75 dark:bg-[#111B2E] border-[#E4EAF2] dark:border-[#22314F]'
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${meta.iconBg}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB] leading-snug line-clamp-1">
                        {item.title}
                      </h3>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isUnread && (
                          <span
                            data-testid={`notification-unread-dot-${item.notificationId}`}
                            className="w-2 h-2 rounded-full bg-[#155EEF]"
                            aria-label="Unread"
                          />
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            playTapSound();
                            onDeleteOne(item.notificationId);
                          }}
                          aria-label="Delete notification"
                          data-testid={`notification-delete-${item.notificationId}`}
                          className="p-1 -m-1 rounded-md text-[#94A3B8] hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-[11px] text-[#475467] dark:text-[#CBD5E1] leading-snug line-clamp-1">
                      {item.message}
                    </p>

                    <div className="text-[10px] text-[#667085] dark:text-[#94A3B8] tabular-nums">
                      {formatKathmanduDateTime(item.createdAt)}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
