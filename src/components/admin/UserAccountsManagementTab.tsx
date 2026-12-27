/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Super Admin — User Accounts Governance, Blue Tick & Operational Analytics
 * Exclusively manages non-private identities, account access (Suspend/Block/Activate),
 * Official Blue Tick verification, announcements/notifications, Kathmandu DAU, and audit logs.
 * Zero access to user Khata, Milk Hisab, Byaj, Bills, Notes, or Photos.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  Ban,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Fingerprint,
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
  Smartphone,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  AccountActionHistoryRecord,
  AdminAuditLogRecord,
  AnnouncementAudienceType,
  AppInstallationRecord,
  Language,
  ManagedUserAccountRecord,
  OperationalAccountAnalytics,
  SmartAnnouncementRecord,
  UserNotificationRecord,
  UserNotificationType,
  UserVerificationStatus,
  VerificationHistoryRecord,
} from '../../types';
import { formatKathmanduDate, formatKathmanduDateTime } from '../../utils/kathmanduTime';
import {
  applyAdminAccountStatusAction,
  applyAdminVerificationAction,
  fetchAdminAnnouncements,
  fetchAdminInstallations,
  fetchAdminUserDetail,
  fetchAdminUsersOverview,
  publishAdminAnnouncement,
  saveAdminAnnouncementDraft,
} from '../../utils/userGovernanceClient';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { BlueTickBadge, hasOfficialBlueTick } from '../common/BlueTickBadge';
import { ConfirmDialog } from '../common/ConfirmDialog';

interface UserAccountsManagementTabProps {
  language: Language;
  showToast: (msg: string) => void;
}

type AccountsSubTab = 'directory' | 'verification' | 'notifications' | 'installations' | 'audit';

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
  active: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  suspended: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  blocked: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

const VERIFICATION_BADGE_MAP: Record<UserVerificationStatus, { label: string; tone: string }> = {
  not_verified: {
    label: 'Not Verified',
    tone: 'bg-slate-800/80 text-slate-300 border-slate-700',
  },
  pending: {
    label: 'Pending',
    tone: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  approved: {
    label: 'Approved',
    tone: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  rejected: {
    label: 'Rejected',
    tone: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
};

const ACCESS_REASON_PRESETS = [
  'Policy Violation',
  'Suspicious Activity',
  'Spam / Misuse',
  'Account Verified & Restored',
];

const BLUE_TICK_REASON_PRESETS = [
  'Verified Official Account',
  'Trusted Merchant / Dairy Hub',
  'Re-verification Needed',
];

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

  // Directory & Blue Tick Search / Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [verificationFilter, setVerificationFilter] = useState<string>('ALL');
  const [blueTickOnly, setBlueTickOnly] = useState<boolean>(false);
  const [quickUidInput, setQuickUidInput] = useState<string>('');
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  // Selected User Detail Modal State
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
  const [notifType, setNotifType] = useState<UserNotificationType>('official_announcement');
  const [notifSelectedUids, setNotifSelectedUids] = useState<string[]>([]);
  const [notifScheduledInput, setNotifScheduledInput] = useState<string>('');
  const [notifExpiresInput, setNotifExpiresInput] = useState<string>('');
  const [notifSending, setNotifSending] = useState<boolean>(false);

  // Smart Announcement & Installation Registration State
  const [installations, setInstallations] = useState<AppInstallationRecord[]>([]);
  const [installSummary, setInstallSummary] = useState<{
    total: number;
    active: number;
    guest: number;
    google: number;
    fcmReady: number;
  }>({ total: 0, active: 0, guest: 0, google: 0, fcmReady: 0 });
  const [installSearch, setInstallSearch] = useState<string>('');
  const [installTypeFilter, setInstallTypeFilter] = useState<'all' | 'guest' | 'google'>('all');
  const [installationsLoading, setInstallationsLoading] = useState<boolean>(false);

  const [smartAnnouncements, setSmartAnnouncements] = useState<SmartAnnouncementRecord[]>([]);
  const [editingAnnouncementId, setEditingAnnouncementId] = useState<string | null>(null);
  const [smartAudienceType, setSmartAudienceType] =
    useState<AnnouncementAudienceType>('all_eligible');
  const [smartPriority, setSmartPriority] = useState<'normal' | 'high' | 'urgent'>('normal');
  const [smartLanguage, setSmartLanguage] = useState<'en' | 'hi' | 'ne'>('en');
  const [smartShowPreview, setSmartShowPreview] = useState<boolean>(false);

  const loadSmartInstallationsAndNotices = useCallback(async () => {
    setInstallationsLoading(true);
    try {
      const [instRes, annList] = await Promise.all([
        fetchAdminInstallations().catch(() => null),
        fetchAdminAnnouncements().catch(() => []),
      ]);
      if (instRes) {
        setInstallations(instRes.installations);
        setInstallSummary(instRes.summary);
      }
      setSmartAnnouncements(annList);
    } finally {
      setInstallationsLoading(false);
    }
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchAdminUsersOverview();
      setAnalytics(data.analytics);
      setUsers(data.users);
      setNotifications(data.notifications);
      setAuditLogs(data.auditLogs);
      if (data.authError && data.users.length === 0) {
        setErrorMsg(data.authError);
      }
      if (selectedUser) {
        const refreshed = data.users.find((u) => u.uid === selectedUser.uid);
        if (refreshed) {
          setSelectedUser(refreshed);
        }
      }
      void loadSmartInstallationsAndNotices();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load non-private account directory.');
    } finally {
      setLoading(false);
    }
  }, [selectedUser?.uid, loadSmartInstallationsAndNotices]);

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
    } catch {
      // Keep non-private row info visible even if detail history fetch had partial latency
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCopyUid = async (uid: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    playTapSound();
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedUid(uid);
      showToast(`User ID copied: ${uid}`);
      window.setTimeout(() => {
        setCopiedUid((curr) => (curr === uid ? null : curr));
      }, 1800);
    } catch {
      showToast(`User ID: ${uid}`);
    }
  };

  const blueTickCount = useMemo(
    () => users.filter((u) => hasOfficialBlueTick(u)).length,
    [users]
  );

  const restrictedCount = useMemo(
    () => (analytics?.suspendedAccounts ?? 0) + (analytics?.blockedAccounts ?? 0),
    [analytics]
  );

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter === 'restricted') {
        if (u.accountStatus !== 'suspended' && u.accountStatus !== 'blocked') return false;
      } else if (statusFilter !== 'ALL' && u.accountStatus !== statusFilter) {
        return false;
      }
      if (verificationFilter !== 'ALL' && u.verificationStatus !== verificationFilter) return false;
      if (blueTickOnly && !hasOfficialBlueTick(u)) return false;
      if (q) {
        const haystack = `${u.displayLabel} ${u.email} ${u.phoneNumber} ${u.uid}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [users, searchQuery, statusFilter, verificationFilter, blueTickOnly]);

  const filteredInstallations = useMemo(() => {
    const q = installSearch.trim().toLowerCase();
    return installations.filter((inst) => {
      if (installTypeFilter !== 'all' && inst.userType !== installTypeFilter) return false;
      if (q) {
        const hay = `${inst.installationId} ${inst.uid || ''} ${inst.platform} ${inst.appVersion}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [installations, installSearch, installTypeFilter]);

  const handleSaveOrPublishSmartAnnouncement = async (mode: 'draft' | 'publish') => {
    if (!notifTitle.trim() || !notifMessage.trim()) {
      showToast('Please enter announcement title and message.');
      return;
    }
    if (smartAudienceType === 'selected_users' && notifSelectedUids.length === 0) {
      showToast('Please select at least one Google user.');
      return;
    }

    const scheduledFor = notifScheduledInput ? new Date(notifScheduledInput).getTime() : null;
    const expiresAt = notifExpiresInput ? new Date(notifExpiresInput).getTime() : null;
    if (scheduledFor && (!Number.isFinite(scheduledFor) || scheduledFor <= Date.now())) {
      if (mode === 'draft') {
        showToast('Scheduled time must be in the future.');
        return;
      }
    }
    if (expiresAt && (!Number.isFinite(expiresAt) || expiresAt <= Date.now())) {
      showToast('Expiry date/time must be in the future.');
      return;
    }

    const normalizedType:
      | 'official_announcement'
      | 'admin_important_message'
      | 'new_app_update'
      | 'new_features' =
      notifType === 'admin_important_message' ||
      notifType === 'important_notice' ||
      notifType === 'service_info' ||
      notifType === 'account_notice'
        ? 'admin_important_message'
        : notifType === 'new_app_update' || notifType === 'new_version' || notifType === 'app_update'
        ? 'new_app_update'
        : notifType === 'new_features' || notifType === 'new_feature' || notifType === 'new_calculator'
        ? 'new_features'
        : 'official_announcement';

    setNotifSending(true);
    try {
      const payload = {
        ...(editingAnnouncementId ? { announcementId: editingAnnouncementId } : {}),
        title: notifTitle.trim(),
        message: notifMessage.trim(),
        type: normalizedType,
        priority: smartPriority,
        language: smartLanguage,
        audienceType: smartAudienceType,
        targetUids: smartAudienceType === 'selected_users' ? notifSelectedUids : [],
        scheduledFor: mode === 'draft' ? scheduledFor : null,
        expiresAt,
        relatedModule: 'notifications',
        publishNow: mode === 'publish',
      };

      const saved =
        mode === 'publish'
          ? await publishAdminAnnouncement(payload)
          : await saveAdminAnnouncementDraft(payload);

      setSmartAnnouncements((prev) => [
        saved,
        ...prev.filter((item) => item.announcementId !== saved.announcementId),
      ]);
      setEditingAnnouncementId(null);
      setNotifTitle('');
      setNotifMessage('');
      setNotifSelectedUids([]);
      setNotifScheduledInput('');
      setNotifExpiresInput('');
      playSuccessSound();
      showToast(
        mode === 'publish'
          ? `Published with cutoff. Eligible: ${saved.eligibleUsersCount} Google + ${saved.eligibleGuestInstallationsCount} Guest installs.`
          : saved.status === 'scheduled'
          ? 'Smart announcement scheduled.'
          : 'Smart announcement draft saved.'
      );
    } catch (err: any) {
      showToast(err?.message || 'Unable to process smart announcement.');
    } finally {
      setNotifSending(false);
    }
  };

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
            : `Blue Tick / verification updated to ${res.verificationStatus}`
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

  const handleQuickBlueTickClick = (row: ManagedUserAccountRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    playTapSound();
    const currentlyVerified = hasOfficialBlueTick(row);
    if (currentlyVerified) {
      setPendingConfirm({
        kind: 'verification',
        uid: row.uid,
        label: row.displayLabel,
        actionType: 'remove_blue_tick',
        blueTick: false,
        reason: 'Blue Tick removed by Admin',
      });
    } else {
      setPendingConfirm({
        kind: 'verification',
        uid: row.uid,
        label: row.displayLabel,
        actionType: 'grant_blue_tick',
        verificationStatus: 'approved',
        blueTick: true,
        reason: 'Official Blue Tick granted by Admin',
      });
    }
  };

  const handleQuickUidBlueTickAction = (mode: 'grant' | 'open') => {
    playTapSound();
    const needle = quickUidInput.trim().toLowerCase();
    if (!needle) {
      showToast('Enter or select a User ID or email first.');
      return;
    }
    const matched = users.find(
      (u) => u.uid.toLowerCase() === needle || u.email.toLowerCase() === needle
    );
    const targetUid = matched?.uid || quickUidInput.trim();
    const targetLabel = matched?.displayLabel || targetUid;

    if (mode === 'open') {
      if (matched) {
        void openUserProfile(matched);
      } else {
        void openUserProfile({
          uid: targetUid,
          displayLabel: targetUid,
          email: '',
          phoneNumber: '',
          photoURL: '',
          provider: 'google.com',
          accountStatus: 'active',
          accountStatusReason: '',
          accountStatusUpdatedAt: null,
          accountStatusUpdatedBy: '',
          verificationStatus: 'not_verified',
          blueTick: false,
          verificationReason: '',
          verifiedAt: null,
          verifiedBy: '',
          appVersion: '5.0.0',
          registeredAt: null,
          lastLoginAt: null,
          lastActiveAt: null,
          lastActiveDateKathmandu: '',
          updatedAt: Date.now(),
          authDisabled: false,
          activeTodayKathmandu: false,
        });
      }
      return;
    }

    setPendingConfirm({
      kind: 'verification',
      uid: targetUid,
      label: targetLabel,
      actionType: 'grant_blue_tick',
      verificationStatus: 'approved',
      blueTick: true,
      reason: 'Official Blue Tick granted via User ID by Admin',
    });
  };

  const toggleNotifSelectedUid = (uid: string) => {
    setNotifSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((item) => item !== uid) : [...prev, uid]
    );
  };

  return (
    <div className="space-y-4">
      {/* Command Center Overview Header + 4 KPI Cards */}
      <section className="admin-glass-card rounded-2xl p-4 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-2">
              <Users className="w-4 h-4 shrink-0 text-sky-400" />
              <span>User Governance &amp; Blue Tick Hub</span>
            </h2>
            <p className="text-[11px] text-slate-400 tabular-nums">
              Kathmandu DAU: {analytics?.dailyActiveUsers ?? 0} active today
              {analytics?.dauDateKey ? ` • ${analytics.dauDateKey}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setSubTab('verification');
              }}
              className="min-h-[36px] px-3 rounded-xl bg-[#1D9BF0]/15 hover:bg-[#1D9BF0]/25 text-sky-300 border border-[#1D9BF0]/35 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <BadgeCheck className="w-3.5 h-3.5 text-[#1D9BF0]" />
              <span>Blue Tick ({blueTickCount})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                void loadOverview();
              }}
              disabled={loading}
              className="min-h-[36px] px-3 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 text-slate-100 border border-slate-700 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* 4 Non-Private KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-xl bg-[#071022] border border-slate-800/90">
            <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400 block">
              Total Users
            </span>
            <strong className="text-xl font-extrabold tabular-nums text-white mt-0.5 block">
              {loading && !analytics ? '—' : analytics?.totalAccounts ?? 0}
            </strong>
          </div>

          <div className="p-3 rounded-xl bg-[#071022] border border-emerald-500/20">
            <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-400/90 block">
              Active Accounts
            </span>
            <strong className="text-xl font-extrabold tabular-nums text-emerald-400 mt-0.5 block">
              {loading && !analytics ? '—' : analytics?.activeAccounts ?? 0}
            </strong>
          </div>

          <div className="p-3 rounded-xl bg-[#071022] border border-sky-500/25">
            <span className="text-[10px] font-bold uppercase tracking-wide text-sky-300 block">
              Blue Tick Verified
            </span>
            <strong className="text-xl font-extrabold tabular-nums text-[#38BDF8] mt-0.5 block">
              {loading && users.length === 0 ? '—' : blueTickCount}
            </strong>
          </div>

          <div className="p-3 rounded-xl bg-[#071022] border border-rose-500/20">
            <span className="text-[10px] font-bold uppercase tracking-wide text-rose-300 block">
              Suspended / Blocked
            </span>
            <strong className="text-xl font-extrabold tabular-nums text-rose-400 mt-0.5 block">
              {loading && !analytics ? '—' : restrictedCount}
            </strong>
          </div>
        </div>

        {/* Strict Privacy Isolation Line */}
        <p className="text-[11px] text-emerald-300/90 flex items-center gap-1.5 pt-0.5">
          <Lock className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
          <span>
            Privacy Guard Active: Admin only sees Account ID, Identity, Status &amp; Blue Tick — user Khata, Milk, Byaj, Notes &amp; Photos stay strictly private.
          </span>
        </p>
      </section>

      {errorMsg && (
        <div className="p-3 rounded-2xl bg-rose-950/50 border border-rose-500/35 text-xs text-rose-200 font-semibold flex items-center justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-2.5 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Sub-Navigation Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 p-1.5 rounded-2xl bg-[#071022] border border-slate-800/90">
        {(
          [
            { id: 'directory', icon: Users, label: 'All Users' },
            { id: 'verification', icon: BadgeCheck, label: 'Blue Tick' },
            { id: 'notifications', icon: Bell, label: 'Smart Notices' },
            { id: 'installations', icon: Smartphone, label: `Installs (${installSummary.total})` },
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
                if (item.id === 'installations' || item.id === 'notifications') {
                  void loadSmartInstallationsAndNotices();
                }
              }}
              className={`min-h-[38px] px-2 py-1.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#2563EB] text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* DIRECTORY & BLUE TICK WORKSPACE */}
      {(subTab === 'directory' || subTab === 'verification') && (
        <section className="admin-glass-card rounded-2xl p-4 space-y-3.5">
          {/* Quick Blue Tick by User ID Bar (shown prominently in Blue Tick tab) */}
          {subTab === 'verification' && (
            <div className="p-3.5 rounded-xl bg-[#071022] border border-[#1D9BF0]/30 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <BlueTickBadge size="sm" />
                  <div>
                    <h3 className="text-xs font-extrabold text-white">
                      Quick Blue Tick &amp; User ID Control
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Click any User ID below or paste a User ID / Email to grant Blue Tick or Suspend/Block.
                    </p>
                  </div>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={quickUidInput}
                  onChange={(e) => setQuickUidInput(e.target.value)}
                  placeholder="Paste User ID (UID) or Email..."
                  className="flex-1 h-9 px-3 rounded-xl border border-slate-700 bg-[#0B152A] text-xs font-mono text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#1D9BF0]"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={mutationBusy}
                    onClick={() => handleQuickUidBlueTickAction('grant')}
                    className="h-9 px-3.5 rounded-xl bg-[#1D9BF0] hover:bg-[#1A8CD8] text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <BadgeCheck className="w-3.5 h-3.5" />
                    <span>Give Blue Tick</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickUidBlueTickAction('open')}
                    className="h-9 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                    <span>Suspend / Block</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Search & Filters */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Name, Email, Phone, or User ID (UID)..."
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-700/80 bg-[#071022] text-xs font-medium text-slate-100 placeholder:text-slate-500 outline-none focus:border-sky-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-700 bg-[#071022] font-bold text-slate-200 outline-none focus:border-sky-500"
              >
                <option value="ALL">All Statuses</option>
                <option value="active">Active Only</option>
                <option value="restricted">Suspended / Blocked</option>
                <option value="suspended">Suspended Only</option>
                <option value="blocked">Blocked Only</option>
              </select>

              <select
                value={verificationFilter}
                onChange={(e) => setVerificationFilter(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-700 bg-[#071022] font-bold text-slate-200 outline-none focus:border-sky-500"
              >
                <option value="ALL">All Verification</option>
                <option value="approved">Approved</option>
                <option value="not_verified">Not Verified</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
              </select>

              <button
                type="button"
                onClick={() => setBlueTickOnly((v) => !v)}
                className={`h-8 px-3 rounded-lg border font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  blueTickOnly
                    ? 'bg-[#1D9BF0]/20 border-[#1D9BF0] text-sky-300'
                    : 'bg-[#071022] border-slate-700 text-slate-300 hover:border-slate-500'
                }`}
              >
                <BlueTickBadge size="xs" />
                <span>Blue Tick Only</span>
              </button>

              <span className="ml-auto text-[11px] text-slate-400 font-semibold tabular-nums">
                {filteredUsers.length} / {users.length} users
              </span>
            </div>
          </div>

          {/* User Directory Rows */}
          <div className="divide-y divide-slate-800/80 max-h-[60vh] overflow-y-auto pr-0.5">
            {loading && users.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Loading non-private user directory...
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                No registered user accounts match your current filters.
              </div>
            ) : (
              filteredUsers.map((row) => {
                const verMeta =
                  VERIFICATION_BADGE_MAP[row.verificationStatus] ||
                  VERIFICATION_BADGE_MAP.not_verified;
                const statusTone = STATUS_BADGE_MAP[row.accountStatus] || STATUS_BADGE_MAP.active;
                const verifiedBlueTick = hasOfficialBlueTick(row);
                const isRestricted =
                  row.accountStatus === 'suspended' || row.accountStatus === 'blocked';

                return (
                  <div
                    key={row.uid}
                    onClick={() => void openUserProfile(row)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void openUserProfile(row);
                      }
                    }}
                    className="py-3.5 px-2.5 rounded-xl hover:bg-[#0D1A33]/75 transition-colors cursor-pointer space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3 flex-wrap sm:flex-nowrap">
                      {/* Left: Avatar + Name + Blue Tick + Email + Phone */}
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div className="w-10 h-10 rounded-full bg-sky-500/15 border border-sky-400/25 overflow-hidden flex items-center justify-center shrink-0">
                          {row.photoURL ? (
                            <img
                              src={row.photoURL}
                              alt={row.displayLabel}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span className="text-xs font-extrabold text-sky-300">
                              {(row.displayLabel || 'U').charAt(0).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                            <p className="text-xs sm:text-sm font-extrabold text-white truncate">
                              {row.displayLabel}
                            </p>
                            {verifiedBlueTick && <BlueTickBadge size="xs" />}
                            <span
                              className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md border whitespace-nowrap shrink-0 ${statusTone}`}
                            >
                              {row.accountStatus}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap shrink-0 ${verMeta.tone}`}
                            >
                              {verifiedBlueTick ? 'Blue Tick' : verMeta.label}
                            </span>
                          </div>

                          <p className="text-[11px] text-slate-300 truncate flex items-center gap-1.5">
                            <Mail className="w-3 h-3 shrink-0 text-slate-400" />
                            <span className="truncate">{row.email || 'No email'}</span>
                          </p>

                          {row.phoneNumber && (
                            <p className="text-[11px] text-slate-400 tabular-nums flex items-center gap-1.5">
                              <Phone className="w-3 h-3 shrink-0" />
                              <span>{row.phoneNumber}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Right: Direct 1-Click Blue Tick + Suspend/Block Quick Actions */}
                      <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto justify-end">
                        <button
                          type="button"
                          disabled={mutationBusy}
                          onClick={(e) => handleQuickBlueTickClick(row, e)}
                          className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                            verifiedBlueTick
                              ? 'bg-[#1D9BF0]/20 border-[#1D9BF0]/50 text-sky-300 hover:bg-[#1D9BF0]/30'
                              : 'bg-[#1D9BF0] hover:bg-[#1A8CD8] border-transparent text-white'
                          }`}
                          title={
                            verifiedBlueTick
                              ? 'Blue Tick Active — Click to manage/remove'
                              : 'Click to grant Official Blue Tick'
                          }
                        >
                          <BadgeCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>{verifiedBlueTick ? 'Blue Tick On' : 'Give Blue Tick'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void openUserProfile(row);
                          }}
                          className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                            isRestricted
                              ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30'
                              : 'bg-rose-500/15 border-rose-500/35 text-rose-300 hover:bg-rose-500/25'
                          }`}
                        >
                          {isRestricted ? (
                            <>
                              <UserCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>Restore</span>
                            </>
                          ) : (
                            <>
                              <Ban className="w-3.5 h-3.5 shrink-0" />
                              <span>Suspend / Block</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Clickable User ID + Metadata Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pl-0 sm:pl-13 text-[10px] text-slate-400 tabular-nums">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void openUserProfile(row);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#071022] border border-sky-400/25 text-sky-300 hover:border-sky-400/60 font-mono font-bold cursor-pointer max-w-[230px] truncate"
                          title="Click User ID to grant Blue Tick or Suspend/Block"
                        >
                          <Fingerprint className="w-3 h-3 shrink-0 text-sky-400" />
                          <span className="truncate">ID: {row.uid}</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => void handleCopyUid(row.uid, e)}
                          className="p-1 rounded-md bg-[#071022] border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
                          title="Copy User ID"
                          aria-label="Copy User ID"
                        >
                          {copiedUid === row.uid ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        {row.activeTodayKathmandu && (
                          <span className="text-emerald-400 font-bold">Active Today</span>
                        )}
                        <span>Reg: {formatKathmanduDate(row.registeredAt)}</span>
                        <span>Active: {formatKathmanduDateTime(row.lastActiveAt || row.lastLoginAt)}</span>
                        <span className="font-mono text-slate-500">v{row.appVersion}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* NOTIFICATIONS & SMART CUTOFF ANNOUNCEMENTS COMPOSER */}
      {subTab === 'notifications' && (
        <div className="space-y-4">
          {/* Smart Cutoff Notice Composer */}
          <div className="admin-glass-card rounded-2xl p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                <Megaphone className="w-4 h-4 text-sky-400" />
                <span>Smart Notice Composer (Installation-Time Cutoff)</span>
              </h3>
              <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded-md">
                Post-cutoff new installs excluded automatically
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { id: 'all_eligible', label: `All Eligible (${installSummary.active})` },
                  { id: 'google_only', label: `Google Only (${installSummary.google})` },
                  { id: 'guest_only', label: `Guest Only (${installSummary.guest})` },
                  { id: 'selected_users', label: 'Selected Users' },
                ] as Array<{ id: AnnouncementAudienceType; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSmartAudienceType(opt.id)}
                  className={`min-h-[38px] px-2 rounded-xl font-bold border cursor-pointer transition-colors text-[11px] ${
                    smartAudienceType === opt.id
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[#071022] text-slate-400 border-slate-700 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {smartAudienceType === 'selected_users' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-bold text-slate-400">
                  <span>Select Google Users ({notifSelectedUids.length} selected)</span>
                  {notifSelectedUids.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setNotifSelectedUids([])}
                      className="text-sky-400 hover:text-sky-300 cursor-pointer"
                    >
                      Clear selection
                    </button>
                  )}
                </div>
                <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-700 bg-[#071022] divide-y divide-slate-800/70">
                  {users.length === 0 ? (
                    <p className="p-3 text-[11px] text-slate-500 text-center">No registered users loaded.</p>
                  ) : (
                    users.map((u) => (
                      <label
                        key={u.uid}
                        className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-slate-800/40"
                      >
                        <input
                          type="checkbox"
                          checked={notifSelectedUids.includes(u.uid)}
                          onChange={() => toggleNotifSelectedUid(u.uid)}
                          className="accent-sky-500"
                        />
                        <span className="text-[11px] font-semibold text-slate-100 truncate">
                          {u.displayLabel}
                        </span>
                        <span className="text-[10px] text-slate-400 truncate ml-auto">
                          {u.email || u.phoneNumber || u.uid.slice(0, 10)}
                        </span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 mb-1">Type</label>
                <select
                  value={notifType}
                  onChange={(e) => setNotifType(e.target.value as UserNotificationType)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-700 bg-[#071022] text-xs font-semibold text-slate-100 outline-none"
                >
                  <option value="official_announcement">Official Announcement</option>
                  <option value="admin_important_message">Admin Important Message</option>
                  <option value="new_app_update">New App Update</option>
                  <option value="new_features">New Features</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-400 mb-1">Priority</label>
                <select
                  value={smartPriority}
                  onChange={(e) => setSmartPriority(e.target.value as 'normal' | 'high' | 'urgent')}
                  className="w-full h-10 px-3 rounded-xl border border-slate-700 bg-[#071022] text-xs font-semibold text-slate-100 outline-none"
                >
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-400 mb-1">Language</label>
                <select
                  value={smartLanguage}
                  onChange={(e) => setSmartLanguage(e.target.value as 'en' | 'hi' | 'ne')}
                  className="w-full h-10 px-3 rounded-xl border border-slate-700 bg-[#071022] text-xs font-semibold text-slate-100 outline-none"
                >
                  <option value="en">English</option>
                  <option value="hi">Hindi (हिन्दी)</option>
                  <option value="ne">Nepali (नेपाली)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-1">Title</label>
              <input
                type="text"
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder="e.g. Important Update for Existing Users"
                className="w-full h-10 px-3 rounded-xl border border-slate-700 bg-[#071022] text-xs font-semibold text-slate-100 placeholder:text-slate-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-1">Message</label>
              <textarea
                rows={3}
                value={notifMessage}
                onChange={(e) => setNotifMessage(e.target.value)}
                placeholder="Write a clear message..."
                className="w-full p-3 rounded-xl border border-slate-700 bg-[#071022] text-xs text-slate-100 placeholder:text-slate-500 outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 mb-1">
                  Schedule Future Publish (Optional)
                </label>
                <input
                  type="datetime-local"
                  value={notifScheduledInput}
                  onChange={(e) => setNotifScheduledInput(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-700 bg-[#071022] text-xs text-slate-100 outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-400 mb-1">
                  Expiry Time (Optional)
                </label>
                <input
                  type="datetime-local"
                  value={notifExpiresInput}
                  onChange={(e) => setNotifExpiresInput(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-700 bg-[#071022] text-xs text-slate-100 outline-none"
                />
              </div>
            </div>

            {smartShowPreview && (notifTitle.trim() || notifMessage.trim()) && (
              <div className="p-3 rounded-xl bg-[#071022] border border-sky-500/40 space-y-1">
                <div className="flex items-center justify-between text-[10px] text-sky-300 font-bold">
                  <span>IN-APP PREVIEW ({smartPriority.toUpperCase()} • {smartLanguage.toUpperCase()})</span>
                  <span>{smartAudienceType.replace(/_/g, ' ')}</span>
                </div>
                <div className="text-xs font-extrabold text-white">{notifTitle || 'Untitled Notice'}</div>
                <div className="text-[11px] text-slate-300">{notifMessage}</div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setSmartShowPreview((p) => !p)}
                className="min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold cursor-pointer"
              >
                {smartShowPreview ? 'Hide Preview' : 'Preview Notice'}
              </button>
              <button
                type="button"
                disabled={notifSending}
                onClick={() => void handleSaveOrPublishSmartAnnouncement('draft')}
                className="min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 border border-sky-500/40 text-sky-200 font-bold cursor-pointer disabled:opacity-60"
              >
                {notifScheduledInput ? 'Save Schedule' : 'Save Draft'}
              </button>
              <button
                type="button"
                disabled={notifSending}
                onClick={() => void handleSaveOrPublishSmartAnnouncement('publish')}
                className="min-h-[40px] rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{notifSending ? 'Publishing...' : 'Publish Now'}</span>
              </button>
            </div>
          </div>

          {/* Truthful Smart Announcement Delivery & Cutoff Analytics */}
          <div className="admin-glass-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                Smart Notices &amp; Truthful Delivery Metrics ({smartAnnouncements.length})
              </h4>
              <span className="text-[10px] text-slate-400">
                FCM Acceptance is tracked separately from Client Delivery ACK
              </span>
            </div>

            {smartAnnouncements.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-400">No smart announcements created yet.</p>
            ) : (
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
                {smartAnnouncements.map((ann) => (
                  <div
                    key={ann.announcementId}
                    className="p-3 rounded-xl bg-[#071022] border border-slate-800 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-extrabold text-white">{ann.title}</span>
                        <span className="ml-2 text-[10px] text-slate-400 uppercase">
                          {ann.audienceType.replace(/_/g, ' ')} • {ann.priority}
                        </span>
                      </div>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-md border shrink-0 ${
                          ann.status === 'published'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : ann.status === 'scheduled'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : ann.status === 'expired'
                            ? 'bg-slate-700/40 text-slate-400 border-slate-700'
                            : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                        }`}
                      >
                        {ann.status}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-300">{ann.message}</p>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] tabular-nums">
                      <div className="px-2 py-1 rounded bg-slate-900/80 text-slate-300">
                        Eligible Users: <strong className="text-white">{ann.eligibleUsersCount}</strong>
                      </div>
                      <div className="px-2 py-1 rounded bg-slate-900/80 text-slate-300">
                        Eligible Guests: <strong className="text-white">{ann.eligibleGuestInstallationsCount}</strong>
                      </div>
                      <div className="px-2 py-1 rounded bg-slate-900/80 text-slate-300">
                        Excluded New: <strong className="text-amber-300">{ann.excludedNewInstallationsCount}</strong>
                      </div>
                      <div className="px-2 py-1 rounded bg-slate-900/80 text-slate-300">
                        Accepted by FCM: <strong className="text-sky-300">{ann.acceptedByFcmCount}</strong>
                      </div>
                      <div className="px-2 py-1 rounded bg-slate-900/80 text-slate-300">
                        Confirmed Delivered: <strong className="text-emerald-300">{ann.deliveredCount}</strong>
                      </div>
                      <div className="px-2 py-1 rounded bg-slate-900/80 text-slate-300">
                        Read: <strong className="text-emerald-400">{ann.readCount}</strong>
                      </div>
                      <div className="px-2 py-1 rounded bg-slate-900/80 text-slate-300">
                        Pending: <strong className="text-slate-200">{ann.pendingCount}</strong>
                      </div>
                      <div className="px-2 py-1 rounded bg-slate-900/80 text-slate-300">
                        Failed: <strong className="text-rose-400">{ann.failedCount}</strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                      <span>
                        {ann.publishedAt
                          ? `Cutoff / Published: ${formatKathmanduDateTime(ann.publishedAt)}`
                          : ann.scheduledFor
                          ? `Scheduled: ${formatKathmanduDateTime(ann.scheduledFor)}`
                          : `Created: ${formatKathmanduDateTime(ann.createdAt)}`}
                        {ann.expiresAt ? ` • Expires: ${formatKathmanduDateTime(ann.expiresAt)}` : ''}
                      </span>
                      {(ann.status === 'draft' || ann.status === 'scheduled') && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAnnouncementId(ann.announcementId);
                              setNotifTitle(ann.title);
                              setNotifMessage(ann.message);
                              setSmartAudienceType(ann.audienceType);
                              setSmartPriority(ann.priority);
                            }}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void publishAdminAnnouncement({ announcementId: ann.announcementId }).then((pub) => {
                              setSmartAnnouncements((prev) =>
                                prev.map((x) => (x.announcementId === pub.announcementId ? pub : x))
                              );
                              showToast('Announcement published.');
                            }).catch((e) => showToast(e?.message || 'Publish failed.'))}
                            className="px-2 py-1 rounded bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold cursor-pointer"
                          >
                            Publish Now
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Legacy Direct/User Notifications Log (Backward Compatibility) */}
          {notifications.length > 0 && (
            <div className="admin-glass-card rounded-2xl p-4 space-y-2.5">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                Legacy Notifications Log ({notifications.length})
              </h4>
              <div className="divide-y divide-slate-800/80 max-h-56 overflow-y-auto">
                {notifications.map((n) => (
                  <div key={n.id} className="py-2 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-white">{n.title}</span>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        {n.deliveryStatus}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300">{n.message}</p>
                    <p className="text-[10px] text-slate-400 tabular-nums">
                      {n.type} • {formatKathmanduDateTime(n.createdAt)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* REGISTERED INSTALLATIONS TAB (NON-PRIVATE METADATA ONLY) */}
      {subTab === 'installations' && (
        <section className="admin-glass-card rounded-2xl p-4 space-y-3.5">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {[
              { label: 'Total Registered', value: installSummary.total, cls: 'text-white' },
              { label: 'Active', value: installSummary.active, cls: 'text-emerald-400' },
              { label: 'Guest Installs', value: installSummary.guest, cls: 'text-amber-300' },
              { label: 'Google Bound', value: installSummary.google, cls: 'text-sky-300' },
              { label: 'FCM Ready', value: installSummary.fcmReady, cls: 'text-emerald-300' },
            ].map((kpi) => (
              <div key={kpi.label} className="p-2.5 rounded-xl bg-[#071022] border border-slate-800">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">{kpi.label}</span>
                <strong className={`text-lg font-extrabold tabular-nums ${kpi.cls}`}>
                  {installationsLoading && installations.length === 0 ? '—' : kpi.value}
                </strong>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={installSearch}
                onChange={(e) => setInstallSearch(e.target.value)}
                placeholder="Search installation ID, UID, platform, or version..."
                className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-700 bg-[#071022] text-xs text-slate-100 placeholder:text-slate-500 outline-none"
              />
            </div>
            <select
              value={installTypeFilter}
              onChange={(e) => setInstallTypeFilter(e.target.value as 'all' | 'guest' | 'google')}
              className="h-9 px-3 rounded-xl border border-slate-700 bg-[#071022] text-xs font-bold text-slate-100 outline-none"
            >
              <option value="all">All Types</option>
              <option value="guest">Guest Only</option>
              <option value="google">Google Account</option>
            </select>
          </div>

          <div className="divide-y divide-slate-800/80 max-h-[420px] overflow-y-auto">
            {filteredInstallations.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                No registered installations match your filter.
              </p>
            ) : (
              filteredInstallations.map((inst) => (
                <div key={inst.installationId} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-sky-300 truncate max-w-[260px]">
                        {inst.installationId}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                          inst.userType === 'google'
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {inst.userType}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 uppercase">
                        {inst.platform} • v{inst.appVersion}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 tabular-nums">
                      Registered: {formatKathmanduDateTime(inst.registeredAt)} • Last Seen:{' '}
                      {formatKathmanduDateTime(inst.lastSeenAt)} • Perm: {inst.notificationPermissionStatus}
                      {inst.uid ? ` • UID: ${inst.uid.slice(0, 12)}...` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-md border ${
                        inst.hasFcmToken
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {inst.hasFcmToken ? 'FCM Token Ready' : 'No FCM Token'}
                    </span>
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-md border ${
                        inst.status === 'active'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                      }`}
                    >
                      {inst.status}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* IMMUTABLE AUDIT LOGS VIEW */}
      {subTab === 'audit' && (
        <section className="admin-glass-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-sky-300">
                Immutable Governance Audit Trail
              </h3>
              <p className="text-[11px] text-slate-400">
                Every status change, Blue Tick grant/removal, and notification is permanently logged.
              </p>
            </div>
            <span className="text-[11px] font-bold text-slate-400 tabular-nums whitespace-nowrap shrink-0">
              {auditLogs.length} entries
            </span>
          </div>

          <div className="divide-y divide-slate-800/80 max-h-[55vh] overflow-y-auto">
            {auditLogs.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">No audit events recorded yet.</p>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="py-2.5 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[10px] font-extrabold font-mono">
                      {log.actionType}
                    </span>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {formatKathmanduDateTime(log.timestamp)}
                    </span>
                  </div>
                  {(log.previousStatus || log.newStatus) && (
                    <p className="text-[11px] font-semibold text-slate-100">
                      {log.previousStatus ? `${log.previousStatus} → ` : ''}
                      {log.newStatus}
                    </p>
                  )}
                  {log.reason && (
                    <p className="text-[11px] text-slate-300">Reason: {log.reason}</p>
                  )}
                  <p className="text-[10px] font-mono text-slate-400">
                    Actor: {log.adminEmail} • Target: {log.targetUid}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* USER NON-PRIVATE PROFILE, BLUE TICK & ACCESS CONTROL MODAL */}
      {selectedUser && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedUser(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[92dvh] rounded-3xl bg-[#070E1D] border border-sky-400/25 shadow-2xl flex flex-col overflow-hidden text-slate-100"
          >
            {/* Modal Header */}
            <header className="px-4 py-3.5 bg-[#0D1B36] border-b border-sky-400/20 text-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-full bg-sky-500/20 border border-sky-400/30 overflow-hidden flex items-center justify-center shrink-0">
                  {selectedUser.photoURL ? (
                    <img
                      src={selectedUser.photoURL}
                      alt={selectedUser.displayLabel}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="text-sm font-extrabold text-sky-300">
                      {(selectedUser.displayLabel || 'U').charAt(0).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-sm font-bold truncate">{selectedUser.displayLabel}</h3>
                    {hasOfficialBlueTick(selectedUser) && <BlueTickBadge size="sm" />}
                  </div>
                  <p className="text-[11px] text-sky-200/80 truncate">
                    {selectedUser.email || selectedUser.phoneNumber || selectedUser.uid}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSmartAudienceType('selected_users');
                    setNotifSelectedUids([selectedUser.uid]);
                    setSubTab('notifications');
                    setSelectedUser(null);
                  }}
                  className="min-h-[32px] px-2.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-[11px] font-bold text-sky-300 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <Bell className="w-3 h-3" />
                  <span>Notice</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedUser(null)}
                  className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </header>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {/* Clickable / Copyable Account UID Banner */}
              <div className="p-3 rounded-2xl bg-[#0B152A] border border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">
                    User ID (UID)
                  </span>
                  <span className="font-mono text-xs font-bold text-sky-300 break-all">
                    {selectedUser.uid}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyUid(selectedUser.uid)}
                  className="min-h-[32px] px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-200 flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {copiedUid === selectedUser.uid ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedUid === selectedUser.uid ? 'Copied' : 'Copy ID'}</span>
                </button>
              </div>

              {/* 1. BLUE TICK & VERIFICATION MANAGEMENT */}
              <div className="rounded-2xl bg-[#0B152A] border border-[#1D9BF0]/30 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#1D9BF0]" />
                    <span>Official Blue Tick Control</span>
                  </h4>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                      hasOfficialBlueTick(selectedUser)
                        ? 'bg-[#1D9BF0]/20 text-sky-300 border-[#1D9BF0]/40'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                  >
                    {hasOfficialBlueTick(selectedUser) ? 'Blue Tick Active' : 'Not Verified'}
                  </span>
                </div>

                {/* Preset reason chips for Blue Tick */}
                <div className="flex flex-wrap gap-1.5">
                  {BLUE_TICK_REASON_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setVerificationReasonInput(preset)}
                      className="px-2 py-1 rounded-lg bg-[#071022] hover:bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-300 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={verificationReasonInput}
                  onChange={(e) => setVerificationReasonInput(e.target.value)}
                  placeholder="Verification note (optional to Grant, required to Remove/Reject)"
                  className="w-full h-9 px-3 rounded-xl border border-slate-700 bg-[#071022] text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#1D9BF0]"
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
                          verificationReasonInput.trim() || 'Official Blue Tick granted by Admin',
                      })
                    }
                    className="min-h-[38px] px-3 rounded-xl bg-[#1D9BF0] hover:bg-[#1A8CD8] text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <BadgeCheck className="w-4 h-4 shrink-0" />
                    <span>Give Blue Tick</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy || !selectedUser.blueTick}
                    onClick={() =>
                      setPendingConfirm({
                        kind: 'verification',
                        uid: selectedUser.uid,
                        label: selectedUser.displayLabel,
                        actionType: 'remove_blue_tick',
                        blueTick: false,
                        reason: verificationReasonInput.trim() || 'Blue Tick removed by Admin',
                      })
                    }
                    className="min-h-[38px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <ShieldX className="w-3.5 h-3.5 shrink-0 text-rose-400" />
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
                          verificationReasonInput.trim() || 'Verification approved by Admin',
                      })
                    }
                    className="min-h-[36px] px-3 rounded-xl bg-emerald-600/90 hover:bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Approve Verify</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy}
                    onClick={() => {
                      if (verificationReasonInput.trim().length < 2) {
                        showToast('Please enter or tap a reason when rejecting verification.');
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
                    className="min-h-[36px] px-3 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <XCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Reject Verify</span>
                  </button>
                </div>

                {/* Verification Status Selector */}
                <div className="flex gap-2 items-center pt-1">
                  <select
                    value={selectedVerStatusInput}
                    onChange={(e) =>
                      setSelectedVerStatusInput(e.target.value as UserVerificationStatus)
                    }
                    className="flex-1 h-9 px-2.5 rounded-xl border border-slate-700 bg-[#071022] text-xs font-bold text-slate-100 outline-none"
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
                        blueTick:
                          selectedVerStatusInput === 'approved' ? selectedUser.blueTick : false,
                        reason:
                          verificationReasonInput.trim() ||
                          `Verification status changed to ${selectedVerStatusInput}`,
                      })
                    }
                    className="h-9 px-3.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    Set Status
                  </button>
                </div>
              </div>

              {/* 2. ACCOUNT ACCESS MANAGEMENT CONTROLS (SUSPEND / BLOCK / ACTIVATE) */}
              <div className="rounded-2xl bg-[#0B152A] border border-slate-800 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                    <span>Suspend / Block Account</span>
                  </h4>
                  <span
                    className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md border ${
                      STATUS_BADGE_MAP[selectedUser.accountStatus] || STATUS_BADGE_MAP.active
                    }`}
                  >
                    {selectedUser.accountStatus}
                  </span>
                </div>

                {selectedUser.accountStatusReason && (
                  <p className="text-[11px] p-2 rounded-lg bg-[#071022] border border-slate-800 text-slate-300">
                    Current Reason: <strong className="text-white">{selectedUser.accountStatusReason}</strong>
                  </p>
                )}

                {/* Preset quick reason chips for Suspend / Block */}
                <div className="flex flex-wrap gap-1.5">
                  {ACCESS_REASON_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setStatusReasonInput(preset)}
                      className="px-2 py-1 rounded-lg bg-[#071022] hover:bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-300 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={statusReasonInput}
                  onChange={(e) => setStatusReasonInput(e.target.value)}
                  placeholder="Enter or pick reason above (required for Suspend / Block)"
                  className="w-full h-9 px-3 rounded-xl border border-slate-700 bg-[#071022] text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-rose-500"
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
                    className="min-h-[36px] px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <UserCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Activate</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy || selectedUser.accountStatus === 'suspended'}
                    onClick={() => {
                      if (statusReasonInput.trim().length < 3) {
                        showToast('Tap a reason chip or type a suspension reason (min 3 chars).');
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
                    className="min-h-[36px] px-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>Suspend</span>
                  </button>

                  <button
                    type="button"
                    disabled={mutationBusy || selectedUser.accountStatus === 'blocked'}
                    onClick={() => {
                      if (statusReasonInput.trim().length < 3) {
                        showToast('Tap a reason chip or type a block reason (min 3 chars).');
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
                    className="min-h-[36px] px-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <Ban className="w-3.5 h-3.5 shrink-0" />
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
                    className="min-h-[36px] px-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Unblock</span>
                  </button>
                </div>
              </div>

              {/* 3. NON-PRIVATE ACTIVITY & HISTORY */}
              <div className="rounded-2xl bg-[#0B152A] border border-slate-800 p-3.5 space-y-3">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-sky-400" />
                  <span>Non-Private Profile &amp; Logs</span>
                </span>

                <div className="grid grid-cols-2 gap-2.5 text-[11px]">
                  <div>
                    <span className="text-slate-400 block">Phone Number</span>
                    <span className="font-bold tabular-nums text-white">
                      {selectedUser.phoneNumber || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">App Version</span>
                    <span className="font-mono font-bold text-white">v{selectedUser.appVersion}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Registration Date</span>
                    <span className="font-semibold tabular-nums text-slate-200">
                      {formatKathmanduDateTime(selectedUser.registeredAt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Last Active (Kathmandu)</span>
                    <span className="font-semibold tabular-nums text-slate-200">
                      {formatKathmanduDateTime(selectedUser.lastActiveAt || selectedUser.lastLoginAt)}
                    </span>
                  </div>
                </div>

                {/* Account Action History */}
                <div className="pt-2 border-t border-slate-800 space-y-1.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">
                    Account Action History ({actionHistory.length})
                  </p>
                  {detailLoading ? (
                    <p className="text-[11px] text-slate-400">Loading history...</p>
                  ) : actionHistory.length === 0 ? (
                    <p className="text-[11px] text-slate-500">No prior status actions.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-28 overflow-y-auto">
                      {actionHistory.map((h) => (
                        <div
                          key={h.id}
                          className="p-2 rounded-lg bg-[#071022] border border-slate-800 text-[10px] space-y-0.5"
                        >
                          <div className="flex justify-between font-bold text-slate-200">
                            <span className="uppercase">{h.actionType}</span>
                            <span className="tabular-nums text-slate-400">
                              {formatKathmanduDateTime(h.timestamp)}
                            </span>
                          </div>
                          <p className="text-slate-300">
                            {h.previousStatus} → <strong className="text-white">{h.newStatus}</strong> •{' '}
                            {h.reason}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Verification History */}
                <div className="pt-2 border-t border-slate-800 space-y-1.5">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">
                    Blue Tick &amp; Verification History ({verificationHistory.length})
                  </p>
                  {detailLoading ? (
                    <p className="text-[11px] text-slate-400">Loading verification history...</p>
                  ) : verificationHistory.length === 0 ? (
                    <p className="text-[11px] text-slate-500">No prior verification changes.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-28 overflow-y-auto">
                      {verificationHistory.map((vh) => (
                        <div
                          key={vh.id}
                          className="p-2 rounded-lg bg-[#071022] border border-slate-800 text-[10px] space-y-0.5"
                        >
                          <div className="flex justify-between font-bold text-slate-200">
                            <span className="uppercase">{vh.actionType.replace(/_/g, ' ')}</span>
                            <span className="tabular-nums text-slate-400">
                              {formatKathmanduDateTime(vh.timestamp)}
                            </span>
                          </div>
                          <p className="text-slate-300">
                            {vh.previousStatus} → <strong className="text-white">{vh.newStatus}</strong> •
                            Blue Tick: {vh.newBlueTick ? 'Granted' : 'None'} • {vh.reason}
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
        darkSurface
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
            : 'Confirm Blue Tick / Verification Change?'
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
