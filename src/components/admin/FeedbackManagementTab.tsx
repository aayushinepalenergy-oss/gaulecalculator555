/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Super Admin User Feedback & Complaints Management Tab
 * Strictly accessible inside verified Super Admin Panel only.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  RefreshCw,
  MessageSquare,
  CheckCircle2,
  Trash2,
  Send,
  Image as ImageIcon,
  X,
  AlertCircle,
  Filter,
  Loader2,
  Calendar,
  User as UserIcon,
  Smartphone,
  ShieldCheck,
  Clock,
} from 'lucide-react';
import {
  FeedbackProblemCategory,
  FeedbackTicket,
  FeedbackTicketStatus,
  Language,
} from '../../types';
import { pick5 } from '../../utils/i18nHelper';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { ConfirmDialog } from '../common/ConfirmDialog';
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_STATUSES,
  formatFeedbackDateTime,
  getFeedbackCategoryLabel,
  getFeedbackStatusBadgeClass,
  getFeedbackStatusLabel,
} from '../../utils/feedbackI18n';
import {
  deleteFeedbackTicketAdmin,
  fetchAllFeedbackTicketsAdmin,
  replyToFeedbackTicketAdmin,
  subscribeAllFeedbackTicketsAdmin,
  summarizeFeedbackTickets,
  updateFeedbackStatusAdmin,
} from '../../utils/feedbackService';

interface FeedbackManagementTabProps {
  language: Language;
  showToast: (msg: string) => void;
}

type KpiFilter =
  | 'all'
  | 'new_problems'
  | 'in_progress'
  | 'replied'
  | 'resolved'
  | 'closed';

export const FeedbackManagementTab: React.FC<FeedbackManagementTabProps> = ({
  language,
  showToast,
}) => {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'FeedbackManagementTab');

  const [tickets, setTickets] = useState<FeedbackTicket[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Filters & search
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<FeedbackProblemCategory | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<FeedbackTicketStatus | 'all'>('all');
  const [kpiFilter, setKpiFilter] = useState<KpiFilter>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  // Selected ticket & actions
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState<string>('');
  const [replyNextStatus, setReplyNextStatus] = useState<FeedbackTicketStatus>('admin_replied');
  const [sendingReply, setSendingReply] = useState<boolean>(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FeedbackTicket | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    const unsub = subscribeAllFeedbackTicketsAdmin((list, err) => {
      if (err) {
        setLoadError(err);
      } else {
        setLoadError('');
        setTickets(list);
      }
      setLoading(false);
    });
    return () => unsub();
  }, []);

  const handleManualRefresh = async () => {
    if (refreshing) return;
    playTapSound();
    setRefreshing(true);
    const res = await fetchAllFeedbackTicketsAdmin();
    setRefreshing(false);
    if (res.error) {
      setLoadError(res.error);
      showToast(res.error);
    } else {
      setLoadError('');
      setTickets(res.tickets);
      showToast(
        p(
          'Feedback list refreshed',
          'फ़ीडबैक सूची रीफ़्रेश हो गई',
          'फ़ीडबैक सूची रीफ़्रेश भइल',
          'फ़ीडबैक सूची रीफ़्रेश भेल',
          'प्रतिक्रिया सूची रिफ्रेस भयो'
        )
      );
    }
  };

  const summary = useMemo(() => summarizeFeedbackTickets(tickets), [tickets]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : 0;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : 0;

    return tickets.filter((t) => {
      if (kpiFilter === 'new_problems' && t.status !== 'submitted' && t.status !== 'under_review') {
        return false;
      }
      if (kpiFilter === 'in_progress' && t.status !== 'in_progress') return false;
      if (kpiFilter === 'replied' && t.status !== 'admin_replied') return false;
      if (kpiFilter === 'resolved' && t.status !== 'resolved') return false;
      if (kpiFilter === 'closed' && t.status !== 'closed') return false;

      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;

      if (fromMs && t.createdAt < fromMs) return false;
      if (toMs && t.createdAt > toMs) return false;

      if (q) {
        const hay = `${t.ticketId} ${t.title} ${t.description} ${t.userEmail || ''} ${
          t.userName || ''
        } ${t.ownerUid}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tickets, kpiFilter, statusFilter, categoryFilter, dateFrom, dateTo, searchQuery]);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.ticketId === selectedTicketId) || null,
    [tickets, selectedTicketId]
  );

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || sendingReply) return;
    const clean = replyText.trim();
    if (!clean) return;

    playTapSound();
    setSendingReply(true);
    const res = await replyToFeedbackTicketAdmin({
      ticket: selectedTicket,
      replyMessage: clean,
      nextStatus: replyNextStatus,
    });
    setSendingReply(false);

    if (res.ok && res.ticket) {
      playSuccessSound();
      setReplyText('');
      setTickets((prev) =>
        prev.map((item) => (item.ticketId === res.ticket!.ticketId ? res.ticket! : item))
      );
      showToast(
        p(
          `Reply sent for ${res.ticket.ticketId}`,
          `${res.ticket.ticketId} पर उत्तर भेजा गया`,
          `${res.ticket.ticketId} पर जवाब भेजल गइल`,
          `${res.ticket.ticketId} पर उत्तर पठाओल गेल`,
          `${res.ticket.ticketId} मा जवाफ पठाइयो`
        )
      );
    } else {
      showToast(res.error || 'Failed to send reply.');
    }
  };

  const handleChangeStatus = async (
    ticket: FeedbackTicket,
    nextStatus: FeedbackTicketStatus
  ) => {
    if (updatingStatusId || ticket.status === nextStatus) return;
    playTapSound();
    setUpdatingStatusId(ticket.ticketId);
    const res = await updateFeedbackStatusAdmin(ticket, nextStatus);
    setUpdatingStatusId(null);
    if (res.ok && res.ticket) {
      playSuccessSound();
      setTickets((prev) =>
        prev.map((item) => (item.ticketId === res.ticket!.ticketId ? res.ticket! : item))
      );
      showToast(
        `${ticket.ticketId} → ${getFeedbackStatusLabel(nextStatus, language)}`
      );
    } else {
      showToast(res.error || 'Failed to update status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    const targetId = deleteTarget.ticketId;
    const res = await deleteFeedbackTicketAdmin(deleteTarget);
    setDeleting(false);
    setDeleteTarget(null);
    if (res.ok) {
      playSuccessSound();
      setTickets((prev) => prev.filter((t) => t.ticketId !== targetId));
      if (selectedTicketId === targetId) setSelectedTicketId(null);
      showToast(
        p(
          `Deleted ticket ${targetId}`,
          `टिकट ${targetId} हटा दिया गया`,
          `टिकट ${targetId} हटा दिहल गइल`,
          `टिकट ${targetId} हटाओल गेल`,
          `टिकट ${targetId} मेटाइयो`
        )
      );
    } else {
      showToast(res.error || 'Could not delete ticket.');
    }
  };

  const resetFilters = () => {
    playTapSound();
    setSearchQuery('');
    setCategoryFilter('all');
    setStatusFilter('all');
    setKpiFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  return (
    <div className="space-y-4 select-none" data-testid="admin-feedback-management-tab">
      {/* Header + Refresh */}
      <div className="neu-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
            <span>
              {p(
                'User Feedback & Complaints',
                'उपयोगकर्ता फ़ीडबैक और शिकायतें',
                'यूज़र फ़ीडबैक आ शिकायत',
                'उपयोगकर्ता फ़ीडबैक आ शिकायत',
                'प्रयोगकर्ता प्रतिक्रिया र गुनासो'
              )}
            </span>
          </h3>
          <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] mt-0.5">
            {p(
              'Real-time problem reports, screenshots, Admin replies, and ticket resolution.',
              'रियल-टाइम समस्या रिपोर्ट, स्क्रीनशॉट, एडमिन उत्तर और टिकट समाधान।',
              'रियल-टाइम समस्या रिपोर्ट, स्क्रीनशॉट, एडमिन जवाब आ समाधान।',
              'रियल-टाइम समस्या रिपोर्ट, स्क्रीनशॉट, एडमिन उत्तर आ समाधान।',
              'वास्तविक समयमा समस्या रिपोर्ट, स्क्रिनसट, एडमिन जवाफ र समाधान।'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleManualRefresh()}
          disabled={refreshing}
          className="neu-btn min-h-[38px] px-3 rounded-xl text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{p('Refresh', 'रीफ़्रेश', 'रीफ़्रेश', 'रीफ़्रेश', 'रिफ्रेस')}</span>
        </button>
      </div>

      {/* 6 KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {(
          [
            {
              id: 'all' as KpiFilter,
              label: p('Total Feedback', 'कुल फ़ीडबैक', 'कुल फ़ीडबैक', 'कुल फ़ीडबैक', 'कुल प्रतिक्रिया'),
              value: summary.total,
              tone: 'text-[#18243A] dark:text-[#EFF4FB]',
            },
            {
              id: 'new_problems' as KpiFilter,
              label: p('New Problems', 'नई समस्याएँ', 'नया समस्या', 'नव समस्या', 'नयाँ समस्या'),
              value: summary.newProblems,
              tone: 'text-sky-700 dark:text-sky-300',
            },
            {
              id: 'in_progress' as KpiFilter,
              label: p('In Progress', 'प्रगति पर', 'काम चल रहल बा', 'प्रगति पर', 'प्रक्रियामा'),
              value: summary.inProgress,
              tone: 'text-indigo-700 dark:text-indigo-300',
            },
            {
              id: 'replied' as KpiFilter,
              label: p('Replied', 'उत्तर दिया गया', 'जवाब दिहल गइल', 'उत्तर देल गेल', 'जवाफ दिइयो'),
              value: summary.replied,
              tone: 'text-purple-700 dark:text-purple-300',
            },
            {
              id: 'resolved' as KpiFilter,
              label: p('Resolved', 'हल हो गया', 'हल भइल', 'समाधान भेल', 'समाधान भयो'),
              value: summary.resolved,
              tone: 'text-emerald-700 dark:text-emerald-300',
            },
            {
              id: 'closed' as KpiFilter,
              label: p('Closed', 'बंद', 'बंद', 'बंद', 'बन्द'),
              value: summary.closed,
              tone: 'text-slate-600 dark:text-slate-300',
            },
          ] as const
        ).map((card) => {
          const active = kpiFilter === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => {
                playTapSound();
                setKpiFilter(card.id);
                setStatusFilter('all');
              }}
              className={`p-3 rounded-2xl text-left transition-all cursor-pointer ${
                active ? 'neu-btn-blue text-white' : 'neu-card'
              }`}
            >
              <p
                className={`text-[10px] font-bold uppercase tracking-wider truncate ${
                  active ? 'text-white/85' : 'text-[#68758A] dark:text-[#94A3B8]'
                }`}
              >
                {card.label}
              </p>
              <p
                className={`text-xl font-black tabular-nums mt-0.5 ${
                  active ? 'text-white' : card.tone
                }`}
              >
                {card.value}
              </p>
            </button>
          );
        })}
      </div>

      {/* Search & Filters */}
      <div className="neu-card rounded-2xl p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
            <span>{p('Search & Filter', 'खोजें और फ़िल्टर करें', 'खोजीं आ फ़िल्टर करीं', 'ताकू आ फ़िल्टर करू', 'खोज र फिल्टर')}</span>
          </span>
          {(searchQuery || categoryFilter !== 'all' || statusFilter !== 'all' || kpiFilter !== 'all' || dateFrom || dateTo) && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-[11px] font-bold text-[#2455C5] dark:text-[#7BA5FF] hover:underline cursor-pointer"
            >
              {p('Reset Filters', 'फ़िल्टर रीसेट करें', 'फ़िल्टर साफ़ करीं', 'फ़िल्टर रीसेट करू', 'फिल्टर रिसेट')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
          {/* Search by Ticket ID / text */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#68758A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={p(
                'Search Ticket ID, email, title...',
                'टिकट ID, ईमेल या शीर्षक खोजें...',
                'टिकट ID, ईमेल भा शीर्षक खोजीं...',
                'टिकट ID, ईमेल वा शीर्षक ताकू...',
                'टिकट ID, इमेल वा शीर्षक खोज्नुहोस्...'
              )}
              className="neu-inset w-full min-h-[40px] pl-8 pr-3 rounded-xl text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
            />
          </div>

          {/* Category filter */}
          <select
            value={categoryFilter}
            onChange={(e) =>
              setCategoryFilter(e.target.value as FeedbackProblemCategory | 'all')
            }
            className="neu-inset w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
          >
            <option value="all">
              {p('All Categories', 'सभी श्रेणियाँ', 'सभे श्रेणी', 'सभ श्रेणी', 'सबै श्रेणी')}
            </option>
            {FEEDBACK_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {getFeedbackCategoryLabel(c, language)}
              </option>
            ))}
          </select>

          {/* Status filter */}
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as FeedbackTicketStatus | 'all');
              setKpiFilter('all');
            }}
            className="neu-inset w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
          >
            <option value="all">
              {p('All Statuses', 'सभी स्थितियाँ', 'सभे स्थिति', 'सभ स्थिति', 'सबै अवस्था')}
            </option>
            {FEEDBACK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {getFeedbackStatusLabel(s, language)}
              </option>
            ))}
          </select>

          {/* Date range */}
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              title="From Date"
              className="neu-inset min-h-[40px] px-2 rounded-xl text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="To Date"
              className="neu-inset min-h-[40px] px-2 rounded-xl text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
            />
          </div>
        </div>
      </div>

      {loadError && (
        <div className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs font-bold text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Tickets List + Selected Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Ticket List */}
        <div className="lg:col-span-5 neu-card rounded-2xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--neu-border-subtle)] flex items-center justify-between text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
            <span>
              {p('Tickets', 'टिकट सूची', 'टिकट सूची', 'टिकट सूची', 'टिकट सूची')} (
              {filteredTickets.length})
            </span>
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2455C5]" />}
          </div>

          <div className="divide-y divide-[var(--neu-border-subtle)] max-h-[65vh] overflow-y-auto">
            {!loading && filteredTickets.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#68758A] dark:text-[#94A3B8]">
                {p(
                  'No matching feedback tickets found.',
                  'कोई मेल खाने वाला फ़ीडबैक टिकट नहीं मिला।',
                  'कवनो मेल खाए वाला टिकट ना मिलल।',
                  'कोनो मेल खाय बला टिकट नहि भेटल।',
                  'मिल्ने खालको कुनै प्रतिक्रिया टिकट भेटिएन।'
                )}
              </div>
            ) : (
              filteredTickets.map((ticket) => {
                const isSelected = selectedTicket?.ticketId === ticket.ticketId;
                return (
                  <button
                    key={ticket.ticketId}
                    type="button"
                    data-testid={`admin-feedback-row-${ticket.ticketId}`}
                    onClick={() => {
                      playTapSound();
                      setSelectedTicketId(ticket.ticketId);
                    }}
                    className={`w-full p-3.5 text-left transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'bg-[#DCE7FF]/60 dark:bg-[#1E3561]/70'
                        : 'hover:bg-white/40 dark:hover:bg-white/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-[11px] font-mono font-extrabold text-[#2455C5] dark:text-[#7BA5FF]"
                        data-no-translate="true"
                      >
                        {ticket.ticketId}
                      </span>
                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${getFeedbackStatusBadgeClass(
                          ticket.status
                        )}`}
                      >
                        {getFeedbackStatusLabel(ticket.status, language)}
                      </span>
                    </div>

                    <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] line-clamp-1">
                      {ticket.title}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                      <span>{getFeedbackCategoryLabel(ticket.category, language)}</span>
                      <span>
                        {ticket.isGuest
                          ? 'Guest'
                          : ticket.userEmail || ticket.userName || 'User'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Selected Ticket Detail & Management */}
        <div className="lg:col-span-7 neu-card rounded-2xl p-4 space-y-4">
          {!selectedTicket ? (
            <div className="py-14 text-center space-y-2 text-[#68758A] dark:text-[#94A3B8]">
              <MessageSquare className="w-8 h-8 mx-auto opacity-50" />
              <p className="text-xs font-bold">
                {p(
                  'Select a feedback ticket from the list to read details, reply, or update status.',
                  'विवरण पढ़ने, उत्तर देने या स्थिति बदलने के लिए सूची में से कोई टिकट चुनें।',
                  'विवरण पढ़े भा जवाब देवे खातिर सूची में से टिकट चुनीं।',
                  'विवरण पढ़बाक वा उत्तर देबाक लेल सूची सँ कोनो टिकट चुनू।',
                  'विवरण पढ्न, जवाफ दिन वा अवस्था बदल्न सूचीबाट टिकट छान्नुहोस्।'
                )}
              </p>
            </div>
          ) : (
            <>
              {/* Ticket Header + Quick Actions */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--neu-border-subtle)]">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="text-xs font-mono font-extrabold text-[#2455C5] dark:text-[#7BA5FF]"
                      data-no-translate="true"
                    >
                      {selectedTicket.ticketId}
                    </span>
                    <span
                      className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${getFeedbackStatusBadgeClass(
                        selectedTicket.status
                      )}`}
                    >
                      {getFeedbackStatusLabel(selectedTicket.status, language)}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full neu-inset-sm text-[#18243A] dark:text-[#EFF4FB]">
                      {getFeedbackCategoryLabel(selectedTicket.category, language)}
                    </span>
                  </div>
                  <h4 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] break-words">
                    {selectedTicket.title}
                  </h4>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {selectedTicket.status !== 'resolved' && (
                    <button
                      type="button"
                      data-testid="admin-feedback-mark-resolved-btn"
                      disabled={updatingStatusId === selectedTicket.ticketId}
                      onClick={() => void handleChangeStatus(selectedTicket, 'resolved')}
                      className="min-h-[36px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {p('Mark Resolved', 'हल चिह्नित करें', 'हल करीं', 'समाधान चिह्नित करू', 'समाधान चिन्ह लगाउनुहोस्')}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="admin-feedback-delete-btn"
                    onClick={() => {
                      playTapSound();
                      setDeleteTarget(selectedTicket);
                    }}
                    className="min-h-[36px] px-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{p('Delete', 'हटाएँ', 'हटाईं', 'हटाबू', 'मेटाउनुहोस्')}</span>
                  </button>
                </div>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] neu-inset-sm p-3 rounded-xl">
                <div className="flex items-center gap-2 text-[#18243A] dark:text-[#EFF4FB]">
                  <UserIcon className="w-3.5 h-3.5 text-[#2455C5] shrink-0" />
                  <span className="truncate">
                    {selectedTicket.isGuest
                      ? `Guest User (${selectedTicket.ownerUid.slice(0, 10)}…)`
                      : `${selectedTicket.userName || 'User'} • ${
                          selectedTicket.userEmail || selectedTicket.ownerUid
                        }`}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[#68758A] dark:text-[#94A3B8]">
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  <span>{formatFeedbackDateTime(selectedTicket.createdAt)}</span>
                </div>
                <div className="flex items-center gap-2 text-[#68758A] dark:text-[#94A3B8]">
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    v{selectedTicket.appVersion} • {selectedTicket.deviceInfo}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[#68758A] dark:text-[#94A3B8]">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-mono truncate" data-no-translate="true">
                    UID: {selectedTicket.ownerUid}
                  </span>
                </div>
              </div>

              {/* Problem Description */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
                  {p('Problem Description', 'समस्या विवरण', 'समस्या विवरण', 'समस्या विवरण', 'समस्याको विवरण')}
                </p>
                <div className="p-3 rounded-xl bg-white/70 dark:bg-[#0D1526]/70 border border-[var(--neu-border-subtle)] text-xs text-[#18243A] dark:text-[#EFF4FB] whitespace-pre-wrap leading-relaxed select-text">
                  {selectedTicket.description}
                </div>
              </div>

              {/* Screenshots */}
              {selectedTicket.attachmentUrls?.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8] flex items-center gap-1">
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>
                      {p('Attached Screenshot', 'संलग्न स्क्रीनशॉट', 'लगावल स्क्रीनशॉट', 'संलग्न स्क्रीनशॉट', 'संलग्न स्क्रिनसट')}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {selectedTicket.attachmentUrls.map((url, idx) => (
                      <button
                        key={`${url}_${idx}`}
                        type="button"
                        onClick={() => setLightboxUrl(url)}
                        className="rounded-xl overflow-hidden border border-[var(--neu-border-subtle)] hover:opacity-90 cursor-pointer"
                      >
                        <img
                          src={url}
                          alt={`Ticket screenshot ${idx + 1}`}
                          className="h-28 w-auto max-w-[200px] object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Direct Status Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl neu-inset-sm text-xs">
                <span className="font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#2455C5]" />
                  <span>{p('Ticket Status:', 'टिकट स्थिति:', 'टिकट स्थिति:', 'टिकट स्थिति:', 'टिकट अवस्था:')}</span>
                </span>
                <select
                  data-testid="admin-feedback-status-select"
                  value={selectedTicket.status}
                  disabled={updatingStatusId === selectedTicket.ticketId}
                  onChange={(e) =>
                    void handleChangeStatus(
                      selectedTicket,
                      e.target.value as FeedbackTicketStatus
                    )
                  }
                  className="min-h-[36px] px-3 rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none cursor-pointer"
                >
                  {FEEDBACK_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {getFeedbackStatusLabel(s, language)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Conversation History */}
              <div className="space-y-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
                  {p('Conversation History', 'बातचीत का इतिहास', 'बातचीत इतिहास', 'बातचीतक इतिहास', 'वार्तालाप इतिहास')}
                </p>
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {(selectedTicket.conversationHistory || []).map((msg) => {
                    const isAdminMsg = msg.senderRole === 'admin';
                    return (
                      <div
                        key={msg.id}
                        className={`p-3 rounded-xl text-xs space-y-1 ${
                          isAdminMsg
                            ? 'bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#2B4B85] ml-4'
                            : 'bg-white/75 dark:bg-[#0D1526]/75 border border-[var(--neu-border-subtle)] mr-4'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] font-bold">
                          <span
                            className={
                              isAdminMsg
                                ? 'text-[#2455C5] dark:text-[#93C5FD]'
                                : 'text-[#18243A] dark:text-[#EFF4FB]'
                            }
                          >
                            {isAdminMsg ? 'Super Admin (GAULE Support)' : msg.senderName || 'User'}
                          </span>
                          <span className="text-[#68758A] dark:text-[#94A3B8]">
                            {formatFeedbackDateTime(msg.createdAt)}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap text-[#18243A] dark:text-[#EFF4FB] select-text">
                          {msg.message}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Reply Box */}
              <form onSubmit={handleSendReply} className="space-y-2.5 pt-2 border-t border-[var(--neu-border-subtle)]">
                <label className="block text-[11px] font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {p(
                    'Reply Directly to User',
                    'उपयोगकर्ता को सीधा उत्तर लिखें',
                    'यूज़र के सीधा जवाब लिखीं',
                    'उपयोगकर्ता केँ सीधा उत्तर लिखू',
                    'प्रयोगकर्तालाई सिधै जवाफ पठाउनुहोस्'
                  )}
                </label>
                <textarea
                  rows={3}
                  maxLength={4000}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={p(
                    'Write your clear solution or response...',
                    'अपना स्पष्ट उत्तर या समाधान लिखें...',
                    'आपन जवाब भा समाधान लिखीं...',
                    'अपन उत्तर वा समाधान लिखू...',
                    'आफ्नो स्पष्ट जवाफ वा समाधान लेख्नुहोस्...'
                  )}
                  className="neu-inset w-full p-3 rounded-xl text-xs font-medium text-[#18243A] dark:text-[#EFF4FB] outline-none resize-y select-text"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                      {p('Set Status:', 'स्थिति रखें:', 'स्थिति राखीं:', 'स्थिति राखू:', 'अवस्था:')}
                    </span>
                    <select
                      value={replyNextStatus}
                      onChange={(e) =>
                        setReplyNextStatus(e.target.value as FeedbackTicketStatus)
                      }
                      className="neu-inset min-h-[36px] px-2.5 rounded-xl text-[11px] font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                    >
                      <option value="admin_replied">
                        {getFeedbackStatusLabel('admin_replied', language)}
                      </option>
                      <option value="in_progress">
                        {getFeedbackStatusLabel('in_progress', language)}
                      </option>
                      <option value="resolved">
                        {getFeedbackStatusLabel('resolved', language)}
                      </option>
                    </select>
                  </div>

                  <button
                    type="submit"
                    data-testid="admin-feedback-send-reply-btn"
                    disabled={sendingReply || !replyText.trim()}
                    className="neu-btn-blue min-h-[40px] px-4 rounded-xl text-xs font-extrabold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {sendingReply ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {p('Send Reply', 'उत्तर भेजें', 'जवाब भेजीं', 'उत्तर पठाऊ', 'जवाफ पठाउनुहोस्')}
                    </span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title={p('Delete Feedback Ticket', 'फ़ीडबैक टिकट हटाएँ', 'टिकट हटाईं', 'टिकट हटाबू', 'प्रतिक्रिया टिकट मेटाउनुहोस्')}
        message={
          deleteTarget
            ? p(
                `Are you sure you want to permanently delete ${deleteTarget.ticketId}? Attached screenshots will also be removed.`,
                `क्या आप वाकई ${deleteTarget.ticketId} को स्थायी रूप से हटाना चाहते हैं? संलग्न स्क्रीनशॉट भी हट जाएंगे।`,
                `का रउआ ${deleteTarget.ticketId} के हमेशा खातिर हटावल चाहत बानी?`,
                `की अहाँ ${deleteTarget.ticketId} केँ स्थायी रूप सँ हटाबय चाहैत छी?`,
                `के तपाईं ${deleteTarget.ticketId} स्थायी रूपमा मेटाउन चाहनुहुन्छ? संलग्न स्क्रिनसट पनि मेटिनेछ।`
              )
            : ''
        }
        confirmLabel={deleting ? '...' : p('Delete', 'हटाएँ', 'हटाईं', 'हटाबू', 'मेटाउनुहोस्')}
        language={language}
        destructive={true}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />

      {/* Fullscreen Screenshot Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[80] bg-black/85 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
            aria-label="Close Screenshot Preview"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Screenshot attachment full preview"
            className="max-w-full max-h-[85vh] rounded-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
