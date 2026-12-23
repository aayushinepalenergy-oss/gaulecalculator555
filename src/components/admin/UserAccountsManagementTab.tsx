/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Super Admin — Complete User Accounts Management
 * Exclusively manages non-private identities, account access, Blue Tick verification,
 * announcements/notifications, operational DAU (Asia/Kathmandu), and immutable audit logs.
 * Zero access to user Khata, Milk Hisab, Byaj, Bills, Notes, or Photos.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  Bell,
  CheckCircle2,
  Clock,
  Filter,
  History,
  Lock,
  Mail,
  Megaphone,
  Phone,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  AccountActionHistoryRecord,
  AdminAuditLogRecord,
  Language,
  ManagedUserAccountRecord,
  OperationalAccountAnalytics,
  UserNotificationRecord,
  UserNotificationType,
  UserVerificationStatus,
  VerificationHistoryRecord,
} from '../../types';
import { formatKathmanduDate, formatKathmanduDateTime } from '../../utils/kathmanduTime';
import {
  applyAdminAccountStatusAction,
  applyAdminVerificationAction,
  fetchAdminUserDetail,
  fetchAdminUsersOverview,
  sendAdminUserNotification,
} from '../../utils/userGovernanceClient';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { BlueTickBadge, hasOfficialBlueTick } from '../common/BlueTickBadge';
import { ConfirmDialog } from '../common/ConfirmDialog';

interface UserAccountsManagementTabProps {
  language: Language;
  showToast: (msg: string) => void;
}

type AccountsSubTab = 'directory' | 'verification' | 'notifications' | 'audit';

type PendingConfirmAction =
  | {
      kind: 'status';
      uid: string;
      label: string;
      actionType: 'activate' | 'suspend' | 'block' | 'unblock';
      reason: string;
    }
  | {
      kind: 'verification';
      uid: string;
      label: string;
      actionType: VerificationHistoryRecord['actionType'];
      verificationStatus?: UserVerificationStatus;
      blueTick?: boolean;
      reason: string;
    };

const STATUS_BADGE_MAP: Record<string, string> = {
  active:
    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
  suspended:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
  blocked:
    'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
};

const VERIFICATION_BADGE_MAP: Record<UserVerificationStatus, { label: string; tone: string }> = {
  not_verified: {
    label: 'Not Verified',
    tone: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800/70 dark:text-slate-300 dark:border-slate-700',
  },
  pending: {
    label: 'Pending',
    tone: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
  },
  approved: {
    label: 'Approved',
    tone: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60',
  },
  rejected: {
    label: 'Rejected',
    tone: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
  },
};

export const UserAccountsManagementTab: React.FC<UserAccountsManagementTabProps> = ({
  language,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<AccountsSubTab>('directory');
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<OperationalAccountAnalytics | null>(null);
  const [users, setUsers] = useState<ManagedUserAccountRecord[]>([]);
  const [notifications, setNotifications] = useState<UserNotificationRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogRecord[]>([]);

  // Directory Search & Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [verificationFilter, setVerificationFilter] = useState<string>('ALL');
  const [blueTickOnly, setBlueTickOnly] = useState<boolean>(false);

  // Selected User Detail Drawer State
  const [selectedUser, setSelectedUser] = useState<ManagedUserAccountRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [actionHistory, setActionHistory] = useState<AccountActionHistoryRecord[]>([]);
  const [verificationHistory, setVerificationHistory] = useState<VerificationHistoryRecord[]>([]);
  const [statusReasonInput, setStatusReasonInput] = useState<string>('');
  const [verificationReasonInput, setVerificationReasonInput] = useState<string>('');
  const [selectedVerStatusInput, setSelectedVerStatusInput] =
    useState<UserVerificationStatus>('approved');
  const [mutationBusy, setMutationBusy] = useState<boolean>(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);

  // Notification Composer State
  const [notifTitle, setNotifTitle] = useState<string>('');
  const [notifMessage, setNotifMessage] = useState<string>('');
  const [notifType, setNotifType] = useState<UserNotificationType>('announcement');
  const [notifTargetType, setNotifTargetType] = useState<'all' | 'single'>('all');
  const [notifTargetUid, setNotifTargetUid] = useState<string>('');
  const [notifSending, setNotifSending] = useState<boolean>(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchAdminUsersOverview();
      setAnalytics(data.analytics);
      setUsers(data.users);
      setNotifications(data.notifications);
      setAuditLogs(data.auditLogs);
      if (data.authError) {
        setErrorMsg(data.authError);
      }
      if (selectedUser) {
        const refreshed = data.users.find((u) => u.uid === selectedUser.uid);
        if (refreshed) {
          setSelectedUser(refreshed);
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load non-private account directory.');
    } finally {
      setLoading(false);
    }
  }, [selectedUser?.uid]);

  useEffect(() => {
    void loadOverview();
  }, []);

  const openUserProfile = async (userRow: ManagedUserAccountRecord) => {
    playTapSound();
    setSelectedUser(userRow);
    setStatusReasonInput('');
    setVerificationReasonInput('');
    setSelectedVerStatusInput(userRow.verificationStatus || 'not_verified');
    setDetailLoading(true);
    try {
      const detail = await fetchAdminUserDetail(userRow.uid);
      setSelectedUser(detail.user);
      setActionHistory(detail.actionHistory);
      setVerificationHistory(detail.verificationHistory);
    } catch (err: any) {
      showToast(err?.message || 'Unable to load user activity history');
    } finally {
      setDetailLoading(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter !== 'ALL' && u.accountStatus !== statusFilter) return false;
      if (verificationFilter !== 'ALL' && u.verificationStatus !== verificationFilter) return false;
      if (blueTickOnly && !hasOfficialBlueTick(u)) return false;
      if (q) {
        const haystack = `${u.displayLabel} ${u.email} ${u.phoneNumber} ${u.uid}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [users, searchQuery, statusFilter, verificationFilter, blueTickOnly]);

  const executeConfirmedAction = async () => {
    const pending = pendingConfirm;
    if (!pending) return;
    setPendingConfirm(null);
    setMutationBusy(true);
    try {
      if (pending.kind === 'status') {
        const res = await applyAdminAccountStatusAction({
          targetUid: pending.uid,
          actionType: pending.actionType,
          reason: pending.reason,
        });
        playSuccessSound();
        showToast(
          `Account set to ${res.newStatus.toUpperCase()} (User records preserved intact)`
        );
        setStatusReasonInput('');
      } else {
        const res = await applyAdminVerificationAction({
          targetUid: pending.uid,
          actionType: pending.actionType,
          verificationStatus: pending.verificationStatus,
          blueTick: pending.blueTick,
          reason: pending.reason,
        });
        playSuccessSound();
        showToast(
          res.blueTick
            ? 'Official Blue Tick granted & verified'
            : `Verification updated to ${res.verificationStatus}`
        );
        setVerificationReasonInput('');
      }

      await loadOverview();
      if (selectedUser && selectedUser.uid === pending.uid) {
        const detail = await fetchAdminUserDetail(pending.uid).catch(() => null);
        if (detail) {
          setSelectedUser(detail.user);
          setActionHistory(detail.actionHistory);
          setVerificationHistory(detail.verificationHistory);
        }
      }
    } catch (err: any) {
      showToast(err?.message || 'Action failed');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    playTapSound();
    if (notifTitle.trim().length < 2 || notifMessage.trim().length < 2) {
      showToast('Please enter both notification title and message.');
      return;
    }
    if (notifTargetType === 'single' && !notifTargetUid) {
      showToast('Please select a target user.');
      return;
    }

    const targetUser = users.find((u) => u.uid === notifTargetUid);
    setNotifSending(true);
    try {
      const res = await sendAdminUserNotification({
        title: notifTitle.trim(),
        message: notifMessage.trim(),
        type: notifType,
        targetType: notifTargetType,
        targetUid: notifTargetType === 'single' ? notifTargetUid : 'ALL',
        targetEmail: targetUser?.email || '',
        targetName: targetUser?.displayLabel || '',
      });
      setNotifications((prev) => [res.notification, ...prev]);
      setAuditLogs((prev) => [res.auditEntry, ...prev]);
      setNotifTitle('');
      setNotifMessage('');
      playSuccessSound();
      showToast(
        notifTargetType === 'all'
          ? 'Broadcast notification delivered to all users'
          : `Notification delivered to ${targetUser?.displayLabel || 'user'}`
      );
    } catch (err: any) {
      showToast(err?.message || 'Unable to send notification');
    } finally {
      setNotifSending(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + 4 Live Non-Private Operational Analytics Cards */}
      <section className="rounded-2xl bg-white dark:bg-[#111B2E] border border-[#DCE5F2] dark:border-[#22314F] p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="min-w-0">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#155EEF] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <Users className="w-4 h-4 shrink-0" />
              <span>User Accounts &amp; Operational Analytics</span>
            </h2>
            <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] mt-0.5 tabular-nums">
              Timezone: Asia/Kathmandu
              {analytics?.dauDateKey ? ` • Today: ${analytics.dauDateKey}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              playTapSound();
              void loadOverview();
            }}
            disabled={loading}
            className="min-h-[36px] px-3 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] hover:bg-[#E1ECFF] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Strict Privacy Guarantee Banner */}
        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
          <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            <strong>Privacy Guard Active:</strong> Only non-private account identities, status, verification, and operational DAU appear here. Private Khata, Milk Hisab, Byaj, Notes, Bills, and Photos remain strictly inaccessible.
          </span>
        </div>

        {/* Exactly 4 Non-Private Analytics Cards (Real Data Only) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F]">
            <span className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] block">
              Total Accounts
            </span>
            <strong className="text-xl font-extrabold tabular-nums text-[#172B4D] dark:text-[#EFF4FB]">
              {loading && !analytics ? '—' : analytics?.totalAccounts ?? 0}
            </strong>
          </div>

          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F]">
            <span className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] block">
              Active
            </span>
            <strong className="text-xl font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
              {loading && !analytics ? '—' : analytics?.activeAccounts ?? 0}
            </strong>
          </div>

          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F]">
            <span className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] block">
              Suspended
            </span>
            <strong className="text-xl font-extrabold tabular-nums text-amber-600 dark:text-amber-400">
              {loading && !analytics ? '—' : analytics?.suspendedAccounts ?? 0}
            </strong>
          </div>

          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F]">
            <span className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8] block">
              Daily Active Users
            </span>
            <strong className="text-xl font-extrabold tabular-nums text-[#155EEF] dark:text-[#60A5FA]">
              {loading && !analytics ? '—' : analytics?.dailyActiveUsers ?? 0}
            </strong>
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Sub-Navigation Pills */}
      <div className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#DCE5F2] dark:border-[#22314F]">
        {(
          [
            { id: 'directory', icon: Users, label: 'Accounts' },
            { id: 'verification', icon: ShieldCheck, label: 'Blue Tick' },
            { id: 'notifications', icon: Bell, label: 'Notices' },
            { id: 'audit', icon: History, label: 'Audit Logs' },
          ] as Array<{ id: AccountsSubTab; icon: React.ComponentType<{ className?: string }>; label: string }>
        ).map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                playTapSound();
                setSubTab(item.id);
                if (item.id === 'verification') {
                  setBlueTickOnly(false);
                }
              }}
              className={`min-h-[38px] px-2 py-1.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                active
                  ? 'bg-[#155EEF] text-white shadow-xs'
                  : 'text-[#667085] dark:text-[#94A3B8] hover:text-[#172B4D] dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* DIRECTORY & VERIFICATION VIEWS */}
      {(subTab === 'directory' || subTab === 'verification') && (
        <section className="rounded-2xl bg-white dark:bg-[#111B2E] border border-[#DCE5F2] dark:border-[#22314F] p-4 space-y-3">
          {/* Search & Filters */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-[#667085] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by full name, Google email, phone, or Account UID..."
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-medium text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <div className="flex items-center gap-1 text-[#667085] dark:text-[#94A3B8] font-bold">
                <Filter className="w-3.5 h-3.5" />
                <span>Filters:</span>
              </div>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
              >
                <option value="ALL">All Statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="blocked">Blocked</option>
              </select>

              <select
                value={verificationFilter}
                onChange={(e) => setVerificationFilter(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
              >
                <option value="ALL">All Verification</option>
                <option value="not_verified">Not Verified</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>

              <button
                type="button"
                onClick={() => setBlueTickOnly((v) => !v)}
                className={`h-8 px-2.5 rounded-lg border font-bold flex items-center gap-1 cursor-pointer ${
                  blueTickOnly
                    ? 'bg-[#EFF4FF] border-[#155EEF] text-[#155EEF] dark:bg-[#162B52] dark:text-[#93C5FD]'
                    : 'bg-[#F7F9FC] border-[#DCE5F2] text-[#667085] dark:bg-[#0D1526] dark:border-[#22314F] dark:text-[#94A3B8]'
                }`}
              >
                <BlueTickBadge size="xs" />
                <span>Blue Tick Only</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-[#667085] dark:text-[#94A3B8] font-semibold">
            <span className="tabular-nums">
              Showing {filteredUsers.length} of {users.length} account(s)
            </span>
            <span>Tap any user to manage access &amp; Blue Tick</span>
          </div>

          {/* User Directory List */}
          <div className="divide-y divide-[#E4EAF2] dark:divide-[#22314F] max-h-[58vh] overflow-y-auto">
            {loading && users.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#667085]">
                Loading non-private user directory...
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#667085]">
                No registered user accounts match your current filters.
              </div>
            ) : (
              filteredUsers.map((row) => {
                const verMeta =
                  VERIFICATION_BADGE_MAP[row.verificationStatus] ||
                  VERIFICATION_BADGE_MAP.not_verified;
                const statusTone = STATUS_BADGE_MAP[row.accountStatus] || STATUS_BADGE_MAP.active;
                const verifiedBlueTick = hasOfficialBlueTick(row);

                return (
                  <button
                    key={row.uid}
                    type="button"
                    onClick={() => void openUserProfile(row)}
                    className="w-full text-left py-3 px-2 rounded-xl hover:bg-[#F7F9FC] dark:hover:bg-[#17243D] transition-colors cursor-pointer space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-full bg-[#EFF4FF] dark:bg-[#162B52] border border-[#DCE5F2] dark:border-[#253657] overflow-hidden flex items-center justify-center shrink-0">
                          {row.photoURL ? (
                            <img
                              src={row.photoURL}
                              alt={row.displayLabel}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span className="text-xs font-extrabold text-[#155EEF] dark:text-[#93C5FD]">
                              {(row.displayLabel || 'U').charAt(0).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 min-w-0">
                            <p className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB] truncate">
                              {row.displayLabel}
                            </p>
                            {verifiedBlueTick && <BlueTickBadge size="xs" />}
                            {row.activeTodayKathmandu && (
                              <span
                                className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                                title="Active Today (Asia/Kathmandu)"
                              />
                            )}
                          </div>
                          <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] truncate flex items-center gap-1">
                            <Mail className="w-3 h-3 shrink-0" />
                            <span className="truncate">{row.email || 'No email'}</span>
                          </p>
                          {row.phoneNumber && (
                            <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] tabular-nums flex items-center gap-1">
                              <Phone className="w-2.5 h-2.5 shrink-0" />
                              <span>{row.phoneNumber}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md border ${statusTone}`}
                        >
                          {row.accountStatus}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${verMeta.tone}`}
                        >
                          {verifiedBlueTick ? 'Blue Tick' : verMeta.label}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#667085] dark:text-[#94A3B8] tabular-nums pl-12">
                      <span>Reg: {formatKathmanduDate(row.registeredAt)}</span>
                      <span>Active: {formatKathmanduDateTime(row.lastActiveAt || row.lastLoginAt)}</span>
                      <span className="font-mono">v{row.appVersion}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* NOTIFICATIONS COMPOSER & LOG */}
      {subTab === 'notifications' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSendNotification}
            className="rounded-2xl bg-white dark:bg-[#111B2E] border border-[#DCE5F2] dark:border-[#22314F] p-4 space-y-3 text-xs"
          >
            <h3 className="font-extrabold uppercase tracking-wider text-[#155EEF] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <Megaphone className="w-4 h-4" />
              <span>Send User Notification / Announcement</span>
            </h3>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setNotifTargetType('all')}
                className={`min-h-[38px] rounded-xl font-bold border cursor-pointer ${
                  notifTargetType === 'all'
                    ? 'bg-[#155EEF] text-white border-[#155EEF]'
                    : 'bg-[#F7F9FC] dark:bg-[#0D1526] text-[#667085] border-[#DCE5F2] dark:border-[#22314F]'
                }`}
              >
                Broadcast to All Users
              </button>
              <button
                type="button"
                onClick={() => setNotifTargetType('single')}
                className={`min-h-[38px] rounded-xl font-bold border cursor-pointer ${
                  notifTargetType === 'single'
                    ? 'bg-[#155EEF] text-white border-[#155EEF]'
                    : 'bg-[#F7F9FC] dark:bg-[#0D1526] text-[#667085] border-[#DCE5F2] dark:border-[#22314F]'
                }`}
              >
                One Selected User
              </button>
            </div>

            {notifTargetType === 'single' && (
              <div>
                <label className="block text-[10px] font-bold text-[#667085] mb-1">
                  Target User
                </label>
                <select
                  value={notifTargetUid}
                  onChange={(e) => setNotifTargetUid(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-semibold outline-none"
                >
                  <option value="">-- Choose user --</option>
                  {users.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.displayLabel} ({u.email || u.phoneNumber || u.uid.slice(0, 8)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold text-[#667085] mb-1">
                  Notification Type
                </label>
                <select
                  value={notifType}
                  onChange={(e) => setNotifType(e.target.value as UserNotificationType)}
                  className="w-full h-10 px-3 rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-semibold outline-none"
                >
                  <option value="announcement">Announcement</option>
                  <option value="maintenance">Maintenance Notice</option>
                  <option value="app_update">App Update Announcement</option>
                  <option value="service_info">Important Service Info</option>
                  <option value="account_notice">Account Notice</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-[#667085] mb-1">
                  Title
                </label>
                <input
                  type="text"
                  value={notifTitle}
                  onChange={(e) => setNotifTitle(e.target.value)}
                  placeholder="e.g. Scheduled Update v5.1"
                  className="w-full h-10 px-3 rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-semibold outline-none focus:border-[#155EEF]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-[#667085] mb-1">
                Message
              </label>
              <textarea
                rows={3}
                value={notifMessage}
                onChange={(e) => setNotifMessage(e.target.value)}
                placeholder="Write a clear notice for users..."
                className="w-full p-3 rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs outline-none focus:border-[#155EEF]"
              />
            </div>

            <button
              type="submit"
              disabled={notifSending}
              className="w-full min-h-[42px] rounded-xl bg-[#155EEF] hover:bg-[#1249C4] text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{notifSending ? 'Sending...' : 'Send Notification'}</span>
            </button>
          </form>

          {/* Delivery Log */}
          <div className="rounded-2xl bg-white dark:bg-[#111B2E] border border-[#DCE5F2] dark:border-[#22314F] p-4 space-y-2.5">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#667085] dark:text-[#94A3B8]">
              Recent Announcements &amp; Delivery Status ({notifications.length})
            </h4>
            <div className="divide-y divide-[#E4EAF2] dark:divide-[#22314F] max-h-72 overflow-y-auto">
              {notifications.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#667085]">
                  No notifications sent yet.
                </p>
              ) : (
                notifications.map((n) => (
                  <div key={n.id} className="py-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB]">
                        {n.title}
                      </span>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60">
                        {n.deliveryStatus}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#475467] dark:text-[#CBD5E1]">{n.message}</p>
                    <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] tabular-nums">
                      Type: {n.type} • Target:{' '}
                      {n.targetType === 'all'
                        ? 'All Users'
                        : n.targetName || n.targetEmail || n.targetUid}{' '}
                      • {formatKathmanduDateTime(n.createdAt)}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* IMMUTABLE AUDIT LOGS VIEW */}
      {subTab === 'audit' && (
        <section className="rounded-2xl bg-white dark:bg-[#111B2E] border border-[#DCE5F2] dark:border-[#22314F] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#155EEF] dark:text-[#7BA5FF]">
                Immutable Governance Audit Trail
              </h3>
              <p className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                Every status change, Blue Tick grant/removal, and notification is permanently logged.
              </p>
            </div>
            <span className="text-[11px] font-bold text-[#667085] tabular-nums">
              {auditLogs.length} entries
            </span>
          </div>

          <div className="divide-y divide-[#E4EAF2] dark:divide-[#22314F] max-h-[55vh] overflow-y-auto">
            {auditLogs.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#667085]">No audit events recorded yet.</p>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="py-2.5 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] text-[10px] font-extrabold font-mono">
                      {log.actionType}
                    </span>
                    <span className="text-[10px] text-[#667085] tabular-nums">
                      {formatKathmanduDateTime(log.timestamp)}
                    </span>
                  </div>
                  {(log.previousStatus || log.newStatus) && (
                    <p className="text-[11px] font-semibold text-[#172B4D] dark:text-[#EFF4FB]">
                      {log.previousStatus ? `${log.previousStatus} → ` : ''}
                      {log.newStatus}
                    </p>
                  )}
                  {log.reason && (
                    <p className="text-[11px] text-[#475467] dark:text-[#CBD5E1]">
                      Reason: {log.reason}
                    </p>
                  )}
                  <p className="text-[10px] font-mono text-[#667085]">
                    Actor: {log.adminEmail} • Target: {log.targetUid}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* USER NON-PRIVATE PROFILE, ACCESS & BLUE TICK MANAGEMENT MODAL */}
      {selectedUser && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedUser(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90dvh] rounded-3xl bg-[#F7F9FC] dark:bg-[#0B1220] border border-[#DCE5F2] dark:border-[#22314F] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Modal Header */}
            <header className="px-4 py-3.5 bg-[#12316B] dark:bg-[#0F1B33] text-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white/20 overflow-hidden flex items-center justify-center shrink-0">
                  {selectedUser.photoURL ? (
                    <img
                      src={selectedUser.photoURL}
                      alt={selectedUser.displayLabel}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="text-xs font-extrabold">
                      {(selectedUser.displayLabel || 'U').charAt(0).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <h3 className="text-sm font-bold truncate">{selectedUser.displayLabel}</h3>
                    {hasOfficialBlueTick(selectedUser) && <BlueTickBadge size="sm" />}
                  </div>
                  <p className="text-[11px] text-[#DCE7FF] truncate">
                    {selectedUser.email || selectedUser.phoneNumber || selectedUser.uid}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {/* Non-Private Identity & Operational Activity Summary */}
              <div className="rounded-2xl bg-white dark:bg-[#111B2E] border border-[#DCE5F2] dark:border-[#22314F] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#155EEF] dark:text-[#7BA5FF] flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5" />
                    <span>Non-Private Profile &amp; Activity</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setNotifTargetType('single');
                      setNotifTargetUid(selectedUser.uid);
                      setSubTab('notifications');
                      setSelectedUser(null);
                    }}
                    className="text-[11px] font-bold text-[#155EEF] dark:text-[#93C5FD] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Bell className="w-3 h-3" />
                    <span>Send Notice</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                  <div>
                    <span className="text-[#667085] block">Account UID</span>
                    <span className="font-mono font-bold break-all">{selectedUser.uid}</span>
                  </div>
                  <div>
                    <span className="text-[#667085] block">Phone Number</span>
                    <span className="font-bold tabular-nums">
                      {selectedUser.phoneNumber || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#667085] block">Registration Date</span>
                    <span className="font-semibold tabular-nums">
                      {formatKathmanduDateTime(selectedUser.registeredAt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#667085] block">Last Login</span>
                    <span className="font-semibold tabular-nums">
                      {formatKathmanduDateTime(selectedUser.lastLoginAt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#667085] block">Last Active (Kathmandu)</span>
                    <span className="font-semibold tabular-nums">
                      {formatKathmanduDateTime(selectedUser.lastActiveAt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#667085] block">App Version</span>
                    <span className="font-mono font-bold">v{selectedUser.appVersion}</span>
                  </div>
                  <div>
                    <span className="text-[#667085] block">Account Status</span>
                    <span className="font-extrabold uppercase">{selectedUser.accountStatus}</span>
                  </div>
                  <div>
                    <span className="text-[#667085] block">Official Blue Tick</span>
                    <span className="font-bold">
                      {hasOfficialBlueTick(selectedUser) ? 'Granted (Official)' : 'Not Granted'}
                    </span>
                  </div>
                </div>
              </div>

              {/* ACCOUNT ACCESS MANAGEMENT CONTROLS */}
              <div className="rounded-2xl bg-white dark:bg-[#111B2E] border border-[#DCE5F2] dark:border-[#22314F] p-3.5 space-y-2.5">
                <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-[#155EEF] dark:text-[#7BA5FF] flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Account Access Controls (Server-Enforced)</span>
                </h4>

                {selectedUser.accountStatusReason && (
                  <p className="text-[11px] p-2 rounded-lg bg-[#F7F9FC] dark:bg-[#0D1526] text-[#475467] dark:text-[#CBD5E1]">
                    Current Reason: <strong>{selectedUser.accountStatusReason}</strong>
                  </p>
                )}

                <input
                  type="text"
                  value={statusReasonInput}
                  onChange={(e) => setStatusReasonInput(e.target.value)}
                  placeholder="Enter reason (required for Suspend / Block)"
                  className="w-full h-9 px-3 rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs outline-none focus:border-[#155EEF]"
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    disabled={mutationBusy || selectedUser.accountStatus === 'active'}
                    onClick={() =>
                      setPendingConfirm({
                        kind: 'status',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'activate',
                        reason: statusReasonInput.trim() || 'Activated by Admin',
                      })
                    }
                    className="min-h-[36px] px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Activate</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy || selectedUser.accountStatus === 'suspended'}
                    onClick={() => {
                      if (statusReasonInput.trim().length < 3) {
                        showToast('Please enter a clear suspension reason (min 3 chars).');
                        return;
                      }
                      setPendingConfirm({
                        kind: 'status',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'suspend',
                        reason: statusReasonInput.trim(),
                      });
                    }}
                    className="min-h-[36px] px-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Suspend</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy || selectedUser.accountStatus === 'blocked'}
                    onClick={() => {
                      if (statusReasonInput.trim().length < 3) {
                        showToast('Please enter a clear block reason (min 3 chars).');
                        return;
                      }
                      setPendingConfirm({
                        kind: 'status',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'block',
                        reason: statusReasonInput.trim(),
                      });
                    }}
                    className="min-h-[36px] px-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Block</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy || selectedUser.accountStatus === 'active'}
                    onClick={() =>
                      setPendingConfirm({
                        kind: 'status',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'unblock',
                        reason: statusReasonInput.trim() || 'Unblocked by Admin',
                      })
                    }
                    className="min-h-[36px] px-2.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Unblock</span>
                  </button>
                </div>

                {/* Account Action History */}
                <div className="pt-2 border-t border-[#E4EAF2] dark:border-[#22314F] space-y-1.5">
                  <p className="text-[10px] font-bold text-[#667085] uppercase">
                    Account Action History ({actionHistory.length})
                  </p>
                  {detailLoading ? (
                    <p className="text-[11px] text-[#667085]">Loading history...</p>
                  ) : actionHistory.length === 0 ? (
                    <p className="text-[11px] text-[#667085]">No prior status actions.</p>
                  ) : (
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {actionHistory.map((h) => (
                        <div
                          key={h.id}
                          className="p-2 rounded-lg bg-[#F7F9FC] dark:bg-[#0D1526] text-[10px] space-y-0.5"
                        >
                          <div className="flex justify-between font-bold">
                            <span className="uppercase">{h.actionType}</span>
                            <span className="tabular-nums text-[#667085]">
                              {formatKathmanduDateTime(h.timestamp)}
                            </span>
                          </div>
                          <p>
                            {h.previousStatus} → <strong>{h.newStatus}</strong> • {h.reason}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* BLUE TICK & VERIFICATION MANAGEMENT CONTROLS */}
              <div className="rounded-2xl bg-white dark:bg-[#111B2E] border border-[#DCE5F2] dark:border-[#22314F] p-3.5 space-y-2.5">
                <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-[#155EEF] dark:text-[#7BA5FF] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Blue Tick &amp; Verification Management</span>
                </h4>

                <input
                  type="text"
                  value={verificationReasonInput}
                  onChange={(e) => setVerificationReasonInput(e.target.value)}
                  placeholder="Verification reason / note (required when rejecting or removing Blue Tick)"
                  className="w-full h-9 px-3 rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs outline-none focus:border-[#155EEF]"
                />

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={mutationBusy || hasOfficialBlueTick(selectedUser)}
                    onClick={() =>
                      setPendingConfirm({
                        kind: 'verification',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'grant_blue_tick',
                        verificationStatus: 'approved',
                        blueTick: true,
                        reason:
                          verificationReasonInput.trim() ||
                          'Official Blue Tick granted by Admin',
                      })
                    }
                    className="min-h-[38px] px-3 rounded-xl bg-[#1D9BF0] hover:bg-[#1A8CD8] text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Grant Blue Tick</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy || !selectedUser.blueTick}
                    onClick={() => {
                      if (verificationReasonInput.trim().length < 2) {
                        showToast('Please enter a reason to remove Blue Tick.');
                        return;
                      }
                      setPendingConfirm({
                        kind: 'verification',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'remove_blue_tick',
                        blueTick: false,
                        reason: verificationReasonInput.trim(),
                      });
                    }}
                    className="min-h-[38px] px-3 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    <ShieldX className="w-3.5 h-3.5" />
                    <span>Remove Blue Tick</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy}
                    onClick={() =>
                      setPendingConfirm({
                        kind: 'verification',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'approve_verification',
                        verificationStatus: 'approved',
                        blueTick: true,
                        reason:
                          verificationReasonInput.trim() ||
                          'Verification approved by Admin',
                      })
                    }
                    className="min-h-[36px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve Verification</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy}
                    onClick={() => {
                      if (verificationReasonInput.trim().length < 2) {
                        showToast('Please enter a reason when rejecting verification.');
                        return;
                      }
                      setPendingConfirm({
                        kind: 'verification',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'reject_verification',
                        verificationStatus: 'rejected',
                        blueTick: false,
                        reason: verificationReasonInput.trim(),
                      });
                    }}
                    className="min-h-[36px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Reject Verification</span>
                  </button>
                </div>

                {/* Change Verification Status Selector */}
                <div className="flex gap-2 items-center pt-1">
                  <select
                    value={selectedVerStatusInput}
                    onChange={(e) =>
                      setSelectedVerStatusInput(e.target.value as UserVerificationStatus)
                    }
                    className="flex-1 h-9 px-2.5 rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-bold outline-none"
                  >
                    <option value="not_verified">Not Verified</option>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <button
                    type="button"
                    disabled={mutationBusy}
                    onClick={() =>
                      setPendingConfirm({
                        kind: 'verification',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'set_verification_status',
                        verificationStatus: selectedVerStatusInput,
                        blueTick: selectedVerStatusInput === 'approved' ? selectedUser.blueTick : false,
                        reason:
                          verificationReasonInput.trim() ||
                          `Verification status changed to ${selectedVerStatusInput}`,
                      })
                    }
                    className="h-9 px-3 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    Set Status
                  </button>
                </div>

                {/* Verification History */}
                <div className="pt-2 border-t border-[#E4EAF2] dark:border-[#22314F] space-y-1.5">
                  <p className="text-[10px] font-bold text-[#667085] uppercase">
                    Verification History ({verificationHistory.length})
                  </p>
                  {detailLoading ? (
                    <p className="text-[11px] text-[#667085]">Loading verification history...</p>
                  ) : verificationHistory.length === 0 ? (
                    <p className="text-[11px] text-[#667085]">No prior verification changes.</p>
                  ) : (
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {verificationHistory.map((vh) => (
                        <div
                          key={vh.id}
                          className="p-2 rounded-lg bg-[#F7F9FC] dark:bg-[#0D1526] text-[10px] space-y-0.5"
                        >
                          <div className="flex justify-between font-bold">
                            <span className="uppercase">{vh.actionType.replace(/_/g, ' ')}</span>
                            <span className="tabular-nums text-[#667085]">
                              {formatKathmanduDateTime(vh.timestamp)}
                            </span>
                          </div>
                          <p>
                            {vh.previousStatus} → <strong>{vh.newStatus}</strong> • Blue Tick:{' '}
                            {vh.newBlueTick ? 'Granted' : 'None'} • {vh.reason}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Dialog */}
      <ConfirmDialog
        isOpen={pendingConfirm !== null}
        onCancel={() => setPendingConfirm(null)}
        language={language}
        destructive={
          pendingConfirm?.kind === 'status'
            ? pendingConfirm.actionType === 'suspend' || pendingConfirm.actionType === 'block'
            : pendingConfirm?.actionType === 'reject_verification' ||
              pendingConfirm?.actionType === 'remove_blue_tick'
        }
        title={
          pendingConfirm?.kind === 'status'
            ? `Confirm ${pendingConfirm.actionType.toUpperCase()} Account?`
            : 'Confirm Verification / Blue Tick Change?'
        }
        message={
          pendingConfirm?.kind === 'status'
            ? `Apply "${pendingConfirm.actionType}" to "${pendingConfirm.label}"? User records remain completely untouched and never deleted. Reason: ${pendingConfirm.reason}`
            : pendingConfirm
            ? `Update verification (${pendingConfirm.actionType.replace(/_/g, ' ')}) for "${pendingConfirm.label}"? Reason: ${pendingConfirm.reason}`
            : ''
        }
        confirmLabel="Confirm & Enforce"
        onConfirm={() => {
          void executeConfirmedAction();
        }}
      />
    </div>
  );
};
