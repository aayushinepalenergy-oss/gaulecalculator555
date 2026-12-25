/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — User Help & Feedback / समस्या रिपोर्ट करें Modal
 *
 * Features:
 * - Submit problem reports across 9 categories with optional screenshot (<= 5 MB PNG/JPG/WEBP).
 * - Automatically attaches app version, minimal device info, Google account (if signed in),
 *   internal owner UID, timestamp, and unique Ticket ID.
 * - Supports Guest users & Offline queueing (honest "Queued Offline" status, auto-syncs online).
 * - Live ticket history, Admin reply notifications, and user follow-up messaging.
 * - Supports English, Nepali, Hindi + Light/Dark Neomorphism Soft UI.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  MessageSquarePlus,
  History,
  Send,
  ImagePlus,
  Trash2,
  CheckCircle2,
  WifiOff,
  AlertCircle,
  Loader2,
  RefreshCw,
  Bell,
  ChevronRight,
  ArrowLeft,
  ShieldCheck,
  Clock,
  User as UserIcon,
} from 'lucide-react';
import {
  FeedbackProblemCategory,
  FeedbackTicket,
  Language,
  QueuedOfflineFeedbackItem,
  QueuedOfflineFollowUpItem,
  UserProfile,
} from '../../types';
import { pick5 } from '../../utils/i18nHelper';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { CURRENT_APP_VERSION } from '../../utils/appConfigManager';
import {
  FEEDBACK_CATEGORIES,
  formatFeedbackDateTime,
  getFeedbackCategoryLabel,
  getFeedbackStatusBadgeClass,
  getFeedbackStatusLabel,
} from '../../utils/feedbackI18n';
import {
  collectMinimalDeviceInfo,
  flushOfflineFeedbackQueue,
  getOfflineFeedbackQueue,
  getOfflineFollowUpQueue,
  isFeedbackOnline,
  markTicketReadByUser,
  requestBrowserReplyNotifications,
  sendUserFollowUp,
  submitUserFeedback,
  subscribeFeedbackLocalState,
  subscribeMyFeedbackTickets,
  validateScreenshotFile,
} from '../../utils/feedbackService';

interface HelpFeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  user: UserProfile | null;
  initialTab?: 'submit' | 'tickets';
  showToast: (msg: string) => void;
}

export const HelpFeedbackModal: React.FC<HelpFeedbackModalProps> = ({
  isOpen,
  onClose,
  language,
  user,
  initialTab = 'submit',
  showToast,
}) => {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'HelpFeedbackModal');

  const [activeTab, setActiveTab] = useState<'submit' | 'tickets'>(initialTab);
  const [category, setCategory] = useState<FeedbackProblemCategory>('app_not_working');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [attachmentPreviewUrl, setAttachmentPreviewUrl] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [submissionOutcome, setSubmissionOutcome] = useState<{
    type: 'synced' | 'queued';
    ticketId: string;
    timestamp: number;
  } | null>(null);

  const [tickets, setTickets] = useState<FeedbackTicket[]>([]);
  const [queuedTickets, setQueuedTickets] = useState<QueuedOfflineFeedbackItem[]>(() =>
    getOfflineFeedbackQueue()
  );
  const [queuedFollowUps, setQueuedFollowUps] = useState<QueuedOfflineFollowUpItem[]>(() =>
    getOfflineFollowUpQueue()
  );
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [followUpText, setFollowUpText] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const [followUpError, setFollowUpError] = useState('');
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const refreshQueues = () => {
      setQueuedTickets(getOfflineFeedbackQueue());
      setQueuedFollowUps(getOfflineFollowUpQueue());
    };
    refreshQueues();

    const unsubLocal = subscribeFeedbackLocalState(refreshQueues);
    const unsubRemote = subscribeMyFeedbackTickets((list) => {
      setTickets(list);
    }, user?.uid);

    if (isFeedbackOnline() && (getOfflineFeedbackQueue().length > 0 || getOfflineFollowUpQueue().length > 0)) {
      void flushOfflineFeedbackQueue().then(() => refreshQueues());
    }

    return () => {
      unsubLocal();
      unsubRemote();
    };
  }, [isOpen, user?.uid]);

  useEffect(() => {
    return () => {
      if (attachmentPreviewUrl) {
        URL.revokeObjectURL(attachmentPreviewUrl);
      }
    };
  }, [attachmentPreviewUrl]);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.ticketId === selectedTicketId) || null,
    [tickets, selectedTicketId]
  );

  useEffect(() => {
    if (selectedTicket && selectedTicket.unreadByUser) {
      void markTicketReadByUser(selectedTicket);
    }
  }, [selectedTicket?.ticketId, selectedTicket?.unreadByUser]);

  if (!isOpen) return null;

  const unreadReplyCount = tickets.filter((t) => t.unreadByUser).length;
  const pendingOfflineCount = queuedTickets.length + queuedFollowUps.length;
  const deviceSummary = collectMinimalDeviceInfo();

  const handleSelectScreenshot = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const check = validateScreenshotFile(file);
    if (!check.valid) {
      setFormError(
        p(
          check.error || 'Invalid screenshot file.',
          'केवल PNG, JPG या WEBP इमेज (5 MB तक) चुनें।',
          'सिर्फ PNG, JPG या WEBP फोटो (5 MB तक) चुनीं।',
          'केवल PNG, JPG वा WEBP चित्र (5 MB धरि) चुनू।',
          'PNG, JPG वा WEBP स्क्रिनसट (५ MB सम्म) मात्र छान्नुहोस्।'
        )
      );
      return;
    }
    setFormError('');
    if (attachmentPreviewUrl) URL.revokeObjectURL(attachmentPreviewUrl);
    setAttachmentFile(file);
    setAttachmentPreviewUrl(URL.createObjectURL(file));
  };

  const handleClearScreenshot = () => {
    if (attachmentPreviewUrl) URL.revokeObjectURL(attachmentPreviewUrl);
    setAttachmentFile(null);
    setAttachmentPreviewUrl('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    playTapSound();
    setFormError('');
    setSubmissionOutcome(null);
    setSubmitting(true);

    try {
      const res = await submitUserFeedback(
        {
          category,
          title,
          description,
          attachmentFile,
        },
        user
      );

      if (!res.ok) {
        setFormError(res.error || p('Unable to submit feedback.', 'फीडबैक भेजने में समस्या आई।', 'फीडबैक भेजे में दिक्कत आइल।', 'फीडबैक पठेबा मे समस्या आयल।', 'प्रतिक्रिया पठाउन सकिएन।'));
        return;
      }

      playSuccessSound();
      setTitle('');
      setDescription('');
      handleClearScreenshot();

      if (res.queuedOffline && res.queuedItem) {
        setSubmissionOutcome({
          type: 'queued',
          ticketId: res.queuedItem.ticketId,
          timestamp: res.queuedItem.createdAt,
        });
        showToast(
          p(
            'Saved offline — will submit automatically when internet returns.',
            'ऑफलाइन सेव हो गया — इंटरनेट आने पर अपने आप सबमिट होगा।',
            'ऑफलाइन सेव भइल — इंटरनेट अइला पर अपने आप भेजल जाई।',
            'ऑफलाइन सेव भेल — इंटरनेट अयला पर अपनहि पठाओल जायत।',
            'अफलाइन सेभ भयो — इन्टरनेट आएपछि स्वतः पठाइनेछ।'
          )
        );
      } else if (res.ticket) {
        setSubmissionOutcome({
          type: 'synced',
          ticketId: res.ticket.ticketId,
          timestamp: res.ticket.createdAt,
        });
        showToast(
          p(
            `Feedback submitted! Ticket ID: ${res.ticket.ticketId}`,
            `फीडबैक भेजा गया! टिकट ID: ${res.ticket.ticketId}`,
            `फीडबैक भेजल गइल! टिकट ID: ${res.ticket.ticketId}`,
            `फीडबैक पठाओल गेल! टिकट ID: ${res.ticket.ticketId}`,
            `प्रतिक्रिया पठाइयो! टिकट ID: ${res.ticket.ticketId}`
          )
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || sendingFollowUp) return;
    playTapSound();
    setFollowUpError('');
    setSendingFollowUp(true);
    try {
      const res = await sendUserFollowUp({
        ticket: selectedTicket,
        message: followUpText,
        user,
      });
      if (!res.ok) {
        setFollowUpError(res.error || 'Could not send message.');
        return;
      }
      playSuccessSound();
      setFollowUpText('');
      if (res.queuedOffline) {
        showToast(
          p(
            'Follow-up queued offline — will send automatically online.',
            'संदेश ऑफलाइन सेव हुआ — इंटरनेट आने पर भेजा जाएगा।',
            'संदेश ऑफलाइन सेव भइल — इंटरनेट अइला पर जाई।',
            'संदेश ऑफलाइन सेव भेल — इंटरनेट अयला पर जायत।',
            'सन्देश अफलाइन सेभ भयो — इन्टरनेट आएपछि पठाइनेछ।'
          )
        );
      } else {
        showToast(
          p('Follow-up sent.', 'आपका जवाब भेज दिया गया।', 'राउर जवाब भेजल गइल।', 'अहाँक उत्तर पठाओल गेल।', 'तपाईंको जवाफ पठाइयो।')
        );
      }
    } finally {
      setSendingFollowUp(false);
    }
  };

  const handleManualSync = async () => {
    if (syncingQueue) return;
    playTapSound();
    if (!isFeedbackOnline()) {
      showToast(
        p(
          'Still offline. Connect to internet to sync queued feedback.',
          'अभी इंटरनेट नहीं है। सिंक करने के लिए इंटरनेट चालू करें।',
          'अभी इंटरनेट नइखे। सिंक खातिर इंटरनेट चालू करीं।',
          'अखन इंटरनेट नहि अछि। सिंक लेल इंटरनेट चालू करू।',
          'अझै अफलाइन छ। सिङ्क गर्न इन्टरनेट जडान गर्नुहोस्।'
        )
      );
      return;
    }
    setSyncingQueue(true);
    try {
      const res = await flushOfflineFeedbackQueue();
      setQueuedTickets(getOfflineFeedbackQueue());
      setQueuedFollowUps(getOfflineFollowUpQueue());
      if (res.flushed > 0 && res.failed === 0) {
        playSuccessSound();
        showToast(
          p(
            `Synced ${res.flushed} queued item(s) to support!`,
            `${res.flushed} ऑफलाइन रिपोर्ट सफलतापूर्वक भेजी गईं!`,
            `${res.flushed} ऑफलाइन रिपोर्ट भेजल गइल!`,
            `${res.flushed} ऑफलाइन रिपोर्ट पठाओल गेल!`,
            `${res.flushed} अफलाइन रिपोर्ट पठाइयो!`
          )
        );
      } else if (res.failed > 0) {
        showToast(
          p(
            `Sync incomplete (${res.failed} failed). Check error badge.`,
            `सिंक पूरा नहीं हुआ (${res.failed} विफल)।`,
            `सिंक पूरा ना भइल (${res.failed} फेल)।`,
            `सिंक पूरा नहि भेल (${res.failed} विफल)।`,
            `सिङ्क पूरा भएन (${res.failed} असफल)।`
          )
        );
      }
    } finally {
      setSyncingQueue(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/65 flex items-center justify-center p-2.5 sm:p-4 select-none"
      role="dialog"
      aria-modal="true"
      data-testid="help-feedback-modal"
      onClick={() => {
        playTapSound();
        onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[92dvh] bg-[#EAF0F8] dark:bg-[#151E2E] rounded-3xl shadow-2xl border border-white/60 dark:border-white/10 flex flex-col overflow-hidden"
      >
        {/* Top Navy Header */}
        <header className="neu-blue-panel px-4 py-3.5 text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {selectedTicket && activeTab === 'tickets' ? (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setSelectedTicketId(null);
                  setFollowUpError('');
                }}
                className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Back to tickets"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                <MessageSquarePlus className="w-4.5 h-4.5" />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold truncate">
                {p(
                  'Help & Feedback',
                  'सहायता और समस्या रिपोर्ट',
                  'मदद आ समस्या रिपोर्ट',
                  'सहायता आ समस्या रिपोर्ट',
                  'सहायता र प्रतिक्रिया / समस्या रिपोर्ट'
                )}
              </h2>
              <p className="text-[10px] text-[#DCE7FF] truncate">
                {p(
                  'Report problems, track status & view support replies',
                  'समस्या लिखें, स्थिति देखें और एडमिन का उत्तर पढ़ें',
                  'समस्या भेजीं, स्थिति आ एडमिन जवाब देखीं',
                  'समस्या पठाऊ, स्थिति आ एडमिन उत्तर देखू',
                  'समस्या पठाउनुहोस्, स्थिति हेर्नुहोस् र जवाफ पाउनुहोस्'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="Close Help & Feedback"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </header>

        {/* Sub-Tabs */}
        <div className="px-3.5 pt-3 pb-1 shrink-0">
          <div className="neu-inset grid grid-cols-2 p-1 rounded-2xl gap-1">
            <button
              type="button"
              data-testid="feedback-tab-submit"
              onClick={() => {
                playTapSound();
                setActiveTab('submit');
              }}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                activeTab === 'submit'
                  ? 'neu-btn-blue text-white'
                  : 'text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span className="truncate">
                {p('Report Problem', 'समस्या रिपोर्ट करें', 'समस्या भेजीं', 'समस्या रिपोर्ट करू', 'समस्या रिपोर्ट')}
              </span>
            </button>

            <button
              type="button"
              data-testid="feedback-tab-tickets"
              onClick={() => {
                playTapSound();
                setActiveTab('tickets');
              }}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                activeTab === 'tickets'
                  ? 'neu-btn-blue text-white'
                  : 'text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span className="truncate">
                {p('My Tickets', 'मेरे टिकट', 'हमार टिकट', 'हमर टिकट', 'मेरा टिकटहरू')}
              </span>
              {(unreadReplyCount > 0 || pendingOfflineCount > 0 || tickets.length > 0) && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold tabular-nums ${
                    unreadReplyCount > 0
                      ? 'bg-emerald-500 text-white'
                      : pendingOfflineCount > 0
                      ? 'bg-amber-500 text-white'
                      : activeTab === 'tickets'
                      ? 'bg-white/25 text-white'
                      : 'bg-[#2455C5]/15 text-[#2455C5] dark:text-[#7BA5FF]'
                  }`}
                >
                  {unreadReplyCount > 0
                    ? `${unreadReplyCount} new`
                    : pendingOfflineCount > 0
                    ? `${pendingOfflineCount} offline`
                    : tickets.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3.5">
          {activeTab === 'submit' ? (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              {submissionOutcome && (
                <div
                  data-testid="feedback-submit-banner"
                  className={`p-3.5 rounded-2xl border space-y-2 ${
                    submissionOutcome.type === 'synced'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200'
                      : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {submissionOutcome.type === 'synced' ? (
                      <CheckCircle2 className="w-4.5 h-4.5 shrink-0 mt-0.5" />
                    ) : (
                      <WifiOff className="w-4.5 h-4.5 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-xs font-extrabold">
                        {submissionOutcome.type === 'synced'
                          ? p(
                              'Feedback Submitted Successfully!',
                              'आपका फीडबैक सफलतापूर्वक भेजा गया!',
                              'राउर फीडबैक सफलतापूर्वक भेजल गइल!',
                              'अहाँक फीडबैक सफलतापूर्वक पठाओल गेल!',
                              'तपाईंको प्रतिक्रिया सफलतापूर्वक पठाइयो!'
                            )
                          : p(
                              'Queued Offline (Waiting for Internet)',
                              'ऑफलाइन सुरक्षित सेव हुआ (इंटरनेट का इंतजार)',
                              'ऑफलाइन सेव भइल (इंटरनेट के इंतजार)',
                              'ऑफलाइन सेव भेल (इंटरनेटक प्रतीक्षा)',
                              'अफलाइन सुरक्षित गरियो (इन्टरनेट पर्खँदै)'
                            )}
                      </p>
                      <p className="text-[11px] font-mono font-bold">
                        Ticket ID: {submissionOutcome.ticketId}
                      </p>
                      <p className="text-[11px] opacity-90">
                        {submissionOutcome.type === 'synced'
                          ? p(
                              'Our support team will review and reply inside My Tickets.',
                              'सपोर्ट टीम जांच के बाद "मेरे टिकट" में उत्तर देगी।',
                              'टीम जांच के बाद "हमार टिकट" में जवाब देही।',
                              'टीम जाँचक बाद "हमर टिकट" मे उत्तर देत।',
                              'सपोर्ट टोलीले जाँच गरी "मेरा टिकटहरू" मा जवाफ दिनेछ।'
                            )
                          : p(
                              'It has NOT been sent yet. As soon as your device connects to the internet, it will submit automatically.',
                              'यह अभी सर्वर पर नहीं गया है। इंटरनेट कनेक्ट होते ही यह अपने आप सबमिट हो जाएगा।',
                              'ई अभी सर्वर पर नइखे गइल। इंटरनेट अइला पर अपने आप सबमिट हो जाई।',
                              'ई अखन सर्वर पर नहि गेल अछि। इंटरनेट कनेक्ट होयतहि अपनहि सबमिट भऽ जायत।',
                              'यो अझै सर्भरमा पुगेको छैन। इन्टरनेट जोडिएपछि स्वतः पठाइनेछ।'
                            )}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setActiveTab('tickets');
                    }}
                    className="w-full min-h-[36px] rounded-xl bg-white/80 dark:bg-black/25 text-xs font-extrabold cursor-pointer"
                  >
                    {p('View My Tickets', 'मेरे टिकट देखें', 'हमार टिकट देखीं', 'हमर टिकट देखू', 'मेरा टिकटहरू हेर्नुहोस्')}
                  </button>
                </div>
              )}

              {formError && (
                <div
                  data-testid="feedback-form-error"
                  className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Problem Category */}
              <div className="neu-card rounded-2xl p-3.5 space-y-2">
                <label className="block text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {p('Problem Category', 'समस्या की श्रेणी', 'समस्या के प्रकार', 'समस्याक श्रेणी', 'समस्याको वर्ग')}
                </label>
                <select
                  value={category}
                  data-testid="feedback-category-select"
                  onChange={(e) => setCategory(e.target.value as FeedbackProblemCategory)}
                  className="neu-inset w-full min-h-[44px] px-3 rounded-xl text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] bg-transparent outline-none cursor-pointer"
                >
                  {FEEDBACK_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} className="bg-[#EAF0F8] dark:bg-[#151E2E]">
                      {getFeedbackCategoryLabel(cat, language)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Problem Title & Description */}
              <div className="neu-card rounded-2xl p-3.5 space-y-3">
                <div>
                  <label className="block text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] mb-1.5">
                    {p('Problem Title', 'समस्या का शीर्षक', 'समस्या के नाम', 'समस्याक शीर्षक', 'समस्याको शीर्षक')} *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={160}
                    data-testid="feedback-title-input"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setFormError('');
                    }}
                    placeholder={p(
                      'Short summary (e.g. Milk bill PDF not opening)',
                      'संक्षेप में लिखें (जैसे: दूध का PDF नहीं खुल रहा)',
                      'संक्षेप में लिखीं (जइसे: दूध के PDF नइखे खुलत)',
                      'संक्षेप मे लिखू (जेना: दूधक PDF नहि खुलि रहल अछि)',
                      'छोटो शीर्षक (जस्तै: दूधको PDF खुल्दैन)'
                    )}
                    className="neu-inset w-full min-h-[44px] px-3 rounded-xl text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] mb-1.5">
                    {p('Detailed Problem Description', 'समस्या का पूरा विवरण', 'समस्या के पूरा जानकारी', 'समस्याक पूरा विवरण', 'समस्याको विस्तृत विवरण')} *
                  </label>
                  <textarea
                    rows={4}
                    required
                    minLength={10}
                    maxLength={4000}
                    data-testid="feedback-description-input"
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      setFormError('');
                    }}
                    placeholder={p(
                      'Explain what happened and what steps led to the issue...',
                      'क्या दिक्कत आ रही है और कब आती है, विस्तार से लिखें...',
                      'का दिक्कत आ रहल बा आ कब होला, विस्तार से लिखीं...',
                      'की समस्या आबि रहल अछि आ कहिया होइत अछि, विस्तार सँ लिखू...',
                      'के समस्या आएको हो र कसरी भयो, विस्तृत रूपमा लेख्नुहोस्...'
                    )}
                    className="neu-inset w-full p-3 rounded-xl text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none resize-y"
                  />
                  <div className="flex justify-end mt-1">
                    <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                      {description.length}/4000
                    </span>
                  </div>
                </div>
              </div>

              {/* Optional Screenshot Attachment */}
              <div className="neu-card rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                    {p(
                      'Optional Screenshot (PNG/JPG/WEBP, max 5 MB)',
                      'स्क्रीनशॉट जोड़ें (वैकल्पिक, अधिकतम 5 MB)',
                      'स्क्रीनशॉट जोड़ीं (वैकल्पिक, 5 MB तक)',
                      'स्क्रीनशॉट जोड़ू (वैकल्पिक, 5 MB धरि)',
                      'स्क्रिनसट राख्नुहोस् (वैकल्पिक, अधिकतम ५ MB)'
                    )}
                  </span>
                  {attachmentFile && (
                    <button
                      type="button"
                      onClick={() => {
                        playTapSound();
                        handleClearScreenshot();
                      }}
                      className="text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{p('Remove', 'हटाएँ', 'हटाईं', 'हटाऊ', 'हटाउनुहोस्')}</span>
                    </button>
                  )}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleSelectScreenshot}
                  className="hidden"
                />

                {attachmentPreviewUrl ? (
                  <div className="neu-inset-sm p-2 rounded-2xl flex items-center gap-3">
                    <img
                      src={attachmentPreviewUrl}
                      alt="Screenshot preview"
                      className="w-16 h-16 rounded-xl object-cover border border-white/40 shrink-0 cursor-pointer"
                      onClick={() => setLightboxUrl(attachmentPreviewUrl)}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">
                        {attachmentFile?.name}
                      </p>
                      <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                        {attachmentFile ? `${(attachmentFile.size / 1024).toFixed(1)} KB` : ''}
                      </p>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="feedback-attach-screenshot-btn"
                    onClick={() => {
                      playTapSound();
                      fileInputRef.current?.click();
                    }}
                    className="w-full min-h-[44px] px-3 rounded-xl neu-btn text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ImagePlus className="w-4 h-4" />
                    <span>
                      {p(
                        'Attach Screenshot',
                        'स्क्रीनशॉट चुनें',
                        'स्क्रीनशॉट चुनीं',
                        'स्क्रीनशॉट चुनू',
                        'स्क्रिनसट छान्नुहोस्'
                      )}
                    </span>
                  </button>
                )}
              </div>

              {/* Auto-attached diagnostics summary */}
              <div className="neu-inset-sm rounded-2xl p-3 space-y-1 text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                <p className="font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                  <span>
                    {p(
                      'Automatically attached with ticket:',
                      'रिपोर्ट के साथ स्वतः जुड़ने वाली जानकारी:',
                      'रिपोर्ट के साथ अपने आप जुड़े वाला जानकारी:',
                      'रिपोर्टक संग अपनहि जुड़य वला जानकारी:',
                      'रिपोर्टसँग स्वतः संलग्न हुने विवरण:'
                    )}
                  </span>
                </p>
                <p className="truncate">
                  Account:{' '}
                  <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                    {user && !user.isGuest && user.email ? user.email : 'Guest Mode (Anonymous Support ID)'}
                  </span>
                </p>
                <p className="truncate">
                  App: <span className="font-bold">v{CURRENT_APP_VERSION}</span> • Device:{' '}
                  <span className="font-bold">{deviceSummary}</span>
                </p>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={submitting}
                data-testid="feedback-submit-btn"
                className="w-full min-h-[48px] px-4 rounded-2xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{p('Submitting...', 'भेजा जा रहा है...', 'भेजल जा रहल बा...', 'पठाओल जा रहल अछि...', 'पठाइँदैछ...')}</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>{p('Submit Feedback', 'फीडबैक भेजें', 'फीडबैक भेजीं', 'फीडबैक पठाऊ', 'प्रतिक्रिया पठाउनुहोस्')}</span>
                  </>
                )}
              </button>
            </form>
          ) : selectedTicket ? (
            /* Ticket Thread Detail View */
            <div className="space-y-3" data-testid="feedback-ticket-detail">
              <div className="neu-card rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[10px] font-mono font-extrabold text-[#2455C5] dark:text-[#7BA5FF]">
                      {selectedTicket.ticketId}
                    </span>
                    <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] leading-snug">
                      {selectedTicket.title}
                    </h3>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold shrink-0 ${getFeedbackStatusBadgeClass(
                      selectedTicket.status
                    )}`}
                  >
                    {getFeedbackStatusLabel(selectedTicket.status, language)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                  <span className="px-2 py-0.5 rounded-md neu-inset-sm font-bold">
                    {getFeedbackCategoryLabel(selectedTicket.category, language)}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {formatFeedbackDateTime(selectedTicket.createdAt)}
                  </span>
                </div>

                <p className="text-xs text-[#18243A] dark:text-[#EFF4FB] whitespace-pre-line leading-relaxed neu-inset-sm p-3 rounded-xl">
                  {selectedTicket.description}
                </p>

                {selectedTicket.attachmentUrls?.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {selectedTicket.attachmentUrls.map((url, idx) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => setLightboxUrl(url)}
                        className="rounded-xl overflow-hidden border border-[#2455C5]/30 w-20 h-20 cursor-pointer"
                      >
                        <img
                          src={url}
                          alt={`Attachment ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Conversation Thread */}
              <div className="space-y-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8] px-1">
                  {p('Conversation History', 'बातचीत का इतिहास', 'बातचीत के इतिहास', 'बातचीतक इतिहास', 'संवाद इतिहास')}
                </p>
                {(selectedTicket.conversationHistory || []).map((msg) => {
                  const isAdminMsg = msg.senderRole === 'admin';
                  return (
                    <div
                      key={msg.id}
                      className={`p-3 rounded-2xl border space-y-1 ${
                        isAdminMsg
                          ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70'
                          : 'neu-card-sm border-transparent'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span
                          className={`font-extrabold flex items-center gap-1 ${
                            isAdminMsg
                              ? 'text-[#2455C5] dark:text-[#7BA5FF]'
                              : 'text-[#18243A] dark:text-[#EFF4FB]'
                          }`}
                        >
                          {isAdminMsg ? (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          ) : (
                            <UserIcon className="w-3.5 h-3.5" />
                          )}
                          <span>{isAdminMsg ? 'GAULE Support (Admin)' : msg.senderName}</span>
                        </span>
                        <span className="text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                          {formatFeedbackDateTime(msg.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-[#18243A] dark:text-[#EFF4FB] whitespace-pre-line leading-relaxed">
                        {msg.message}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Follow-Up Form */}
              {selectedTicket.status === 'closed' ? (
                <div className="p-3 rounded-2xl neu-inset-sm text-center text-xs font-bold text-[#68758A] dark:text-[#94A3B8]">
                  {p(
                    'This ticket is closed. Open "Report Problem" if you need further help.',
                    'यह टिकट बंद है। नई सहायता के लिए नया रिपोर्ट भेजें।',
                    'ई टिकट बंद बा। नया मदद खातिर नया रिपोर्ट भेजीं।',
                    'ई टिकट बन्द अछि। नव सहायताक लेल नव रिपोर्ट पठाऊ।',
                    'यो टिकट बन्द गरिएको छ। थप सहयोगका लागि नयाँ रिपोर्ट पठाउनुहोस्।'
                  )}
                </div>
              ) : (
                <form onSubmit={handleSendFollowUp} className="neu-card rounded-2xl p-3 space-y-2.5">
                  {followUpError && (
                    <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                      {followUpError}
                    </p>
                  )}
                  <textarea
                    rows={2}
                    maxLength={2000}
                    data-testid="feedback-followup-input"
                    value={followUpText}
                    onChange={(e) => {
                      setFollowUpText(e.target.value);
                      setFollowUpError('');
                    }}
                    placeholder={p(
                      'Write a follow-up message...',
                      'अपना जवाब या अतिरिक्त जानकारी लिखें...',
                      'आपन जवाब भा जानकारी लिखीं...',
                      'अपन उत्तर वा अतिरिक्त जानकारी लिखू...',
                      'थप सन्देश वा जवाफ लेख्नुहोस्...'
                    )}
                    className="neu-inset w-full p-2.5 rounded-xl text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none resize-none"
                  />
                  <button
                    type="submit"
                    disabled={sendingFollowUp || !followUpText.trim()}
                    data-testid="feedback-followup-send-btn"
                    className="w-full min-h-[42px] rounded-xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {sendingFollowUp ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    <span>{p('Send Follow-up', 'संदेश भेजें', 'संदेश भेजीं', 'संदेश पठाऊ', 'सन्देश पठाउनुहोस्')}</span>
                  </button>
                </form>
              )}
            </div>
          ) : (
            /* Tickets List View */
            <div className="space-y-3" data-testid="feedback-tickets-list">
              {notifPermission === 'default' && (
                <button
                  type="button"
                  onClick={async () => {
                    playTapSound();
                    await requestBrowserReplyNotifications();
                    if ('Notification' in window) setNotifPermission(Notification.permission);
                  }}
                  className="w-full p-2.5 rounded-2xl neu-btn text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>
                    {p(
                      'Enable notifications for Admin replies',
                      'एडमिन के उत्तर की सूचना चालू करें',
                      'एडमिन जवाब के सूचना चालू करीं',
                      'एडमिन उत्तरक सूचना चालू करू',
                      'एडमिन जवाफको सूचना खोल्नुहोस्'
                    )}
                  </span>
                </button>
              )}

              {/* Offline Queued Banner & Items */}
              {pendingOfflineCount > 0 && (
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <WifiOff className="w-4 h-4" />
                      <span>
                        {p(
                          `${pendingOfflineCount} Queued Offline`,
                          `${pendingOfflineCount} ऑफलाइन कतार में`,
                          `${pendingOfflineCount} ऑफलाइन में बाकी`,
                          `${pendingOfflineCount} ऑफलाइन कतार मे`,
                          `${pendingOfflineCount} अफलाइन कतारमा`
                        )}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={handleManualSync}
                      disabled={syncingQueue}
                      data-testid="feedback-sync-queue-btn"
                      className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3 h-3 ${syncingQueue ? 'animate-spin' : ''}`} />
                      <span>{p('Sync Now', 'अभी भेजें', 'अभी भेजीं', 'अखने पठाऊ', 'अहिले सिङ्क गर्नुहोस्')}</span>
                    </button>
                  </div>

                  {queuedTickets.map((q) => (
                    <div
                      key={q.localId}
                      className="p-2.5 rounded-xl bg-white/80 dark:bg-black/25 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                          {q.ticketId}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-[10px] font-bold text-amber-800 dark:text-amber-200">
                          {q.syncState === 'failed' ? 'Retry Pending' : 'Queued (Offline)'}
                        </span>
                      </div>
                      <p className="font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">{q.title}</p>
                      {q.lastError && (
                        <p className="text-[10px] text-rose-600 dark:text-rose-400">{q.lastError}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {tickets.length === 0 && pendingOfflineCount === 0 ? (
                <div className="neu-card rounded-2xl p-8 text-center space-y-2">
                  <History className="w-8 h-8 text-[#94A3B8] mx-auto" />
                  <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                    {p('No feedback tickets yet', 'अभी कोई रिपोर्ट नहीं भेजी गई', 'अभी कवनो रिपोर्ट नइखे', 'अखन कोनो रिपोर्ट नहि अछि', 'अहिलेसम्म कुनै रिपोर्ट पठाइएको छैन')}
                  </p>
                  <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
                    {p(
                      'Submit a problem or suggestion from the Report Problem tab.',
                      'किसी भी समस्या की रिपोर्ट करने के लिए "समस्या रिपोर्ट करें" टैब पर जाएँ।',
                      'कवनो समस्या भेजे खातिर "समस्या भेजीं" टैब पर जाईं।',
                      'कोनो समस्या पठेबाक लेल "समस्या रिपोर्ट करू" टैब पर जाउ।',
                      'कुनै समस्या वा सुझाव पठाउन "समस्या रिपोर्ट" ट्याबमा जानुहोस्।'
                    )}
                  </p>
                </div>
              ) : (
                tickets.map((ticket) => (
                  <button
                    key={ticket.ticketId}
                    type="button"
                    data-testid={`feedback-ticket-row-${ticket.ticketId}`}
                    onClick={() => {
                      playTapSound();
                      setSelectedTicketId(ticket.ticketId);
                    }}
                    className={`w-full text-left p-3.5 rounded-2xl transition-all cursor-pointer space-y-1.5 ${
                      ticket.unreadByUser
                        ? 'neu-card border-2 border-[#2455C5]/50'
                        : 'neu-card'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {ticket.unreadByUser && (
                          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                        )}
                        <span className="text-[10px] font-mono font-extrabold text-[#2455C5] dark:text-[#7BA5FF] truncate">
                          {ticket.ticketId}
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold shrink-0 ${getFeedbackStatusBadgeClass(
                          ticket.status
                        )}`}
                      >
                        {getFeedbackStatusLabel(ticket.status, language)}
                      </span>
                    </div>

                    <h4 className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                      {ticket.title}
                    </h4>

                    <div className="flex items-center justify-between gap-2 text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                      <span className="truncate">
                        {getFeedbackCategoryLabel(ticket.category, language)}
                      </span>
                      <span className="flex items-center gap-1 shrink-0 tabular-nums">
                        <span>{formatFeedbackDateTime(ticket.updatedAt)}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>

                    {ticket.adminReply && (
                      <div className="mt-1 p-2 rounded-xl bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/50 text-[11px] text-[#18243A] dark:text-[#DCE7FF] line-clamp-2">
                        <span className="font-extrabold text-[#2455C5] dark:text-[#7BA5FF]">
                          Support:{' '}
                        </span>
                        {ticket.adminReply}
                      </div>
                    )}
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer Attribution */}
        <footer className="px-4 py-2.5 border-t border-black/5 dark:border-white/10 text-center text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] shrink-0">
          GAULE Calculator v{CURRENT_APP_VERSION} • Developer: <span className="text-[#18243A] dark:text-[#EFF4FB]">RAJAN KUMAR THAKUR</span>
        </footer>
      </div>

      {/* Screenshot Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
            aria-label="Close image preview"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Screenshot attachment"
            className="max-w-full max-h-[85dvh] rounded-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
