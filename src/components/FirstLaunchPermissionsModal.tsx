/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Runtime Permission Setup & Status Screen
 *
 * English-only screen presenting strictly the four core feature permissions:
 *  1. CAMERA (QR Scanner & Document Scanner)
 *  2. MICROPHONE (Ram Naam Jaap Voice Counting)
 *  3. NOTIFICATION (Hisab Reminders & Important Alerts)
 *  4. VIBRATION (Alerts & Notification Vibration; checked via hardware, never runtime prompt)
 *
 * Handles Android 12–15+ and Web runtime flows without faking granted statuses,
 * skips already-granted permissions, explains denials cleanly with Retry Permission
 * and Open App Settings actions, and refreshes live when resuming from Android Settings.
 */

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Camera,
  CheckCircle2,
  ExternalLink,
  Mic,
  RefreshCw,
  ShieldCheck,
  Vibrate,
} from 'lucide-react';
import { Language } from '../types';
import { playTapSound } from '../utils/audio';
import {
  AppPermissionId,
  getPermissionSnapshot,
  getWelcomePermissionOverview,
  markFirstLaunchPermissionsCompleted,
  openPermissionSystemSettings,
  PermissionSnapshot,
  refreshPermissionSnapshot,
  requestSinglePermission,
  runWelcomePermissionFlow,
  subscribePermissionChanges,
  WELCOME_RUNTIME_PERMISSION_IDS,
} from '../utils/permissionManager';

interface FirstLaunchPermissionsModalProps {
  isOpen: boolean;
  language?: Language;
  isReviewMode?: boolean;
  onClose?: () => void;
  onComplete?: () => void;
  showToast?: (msg: string) => void;
}

interface CorePermissionCard {
  id: 'camera' | 'microphone' | 'notifications' | 'vibration';
  heading: 'CAMERA' | 'MICROPHONE' | 'NOTIFICATION' | 'VIBRATION';
  summary: string;
  denialReason: string;
  details?: string[];
  runtimeId?: AppPermissionId;
  icon: React.ComponentType<{ className?: string }>;
}

const CORE_PERMISSION_CARDS: CorePermissionCard[] = [
  {
    id: 'camera',
    heading: 'CAMERA',
    summary: 'QR Scanner & Document Scanner',
    denialReason: 'Camera permission is needed to scan QR codes and documents.',
    details: ['QR Scanner', 'Document Scanner'],
    runtimeId: 'camera',
    icon: Camera,
  },
  {
    id: 'microphone',
    heading: 'MICROPHONE',
    summary: 'Ram Naam Jaap Voice Counting',
    denialReason: 'Microphone permission is needed for Ram Naam Jaap voice counting.',
    runtimeId: 'microphone',
    icon: Mic,
  },
  {
    id: 'notifications',
    heading: 'NOTIFICATION',
    summary: 'Hisab Reminders & Important Alerts',
    denialReason:
      'Notification permission is needed to alert you about payment reminders, support replies, updates, and daily summaries.',
    details: [
      'Hisab Reminder',
      'Payment Due Reminder',
      'Invoice Reminder',
      'Admin Support Reply',
      'Support Chat Message',
      'New App Update',
      'New Features',
      'Official Announcement',
      'Admin Important Message',
      'Daily Hisab Summary',
    ],
    runtimeId: 'notifications',
    icon: Bell,
  },
  {
    id: 'vibration',
    heading: 'VIBRATION',
    summary: 'Alerts & Notification Vibration',
    denialReason: 'Vibration depends on device vibrator hardware support.',
    details: ['Notification Vibration', 'Reminder Alerts'],
    icon: Vibrate,
  },
];

export const FirstLaunchPermissionsModal: React.FC<FirstLaunchPermissionsModalProps> = ({
  isOpen,
  isReviewMode = false,
  onClose,
  onComplete,
  showToast,
}) => {
  const [snapshot, setSnapshot] = useState<PermissionSnapshot>(() => getPermissionSnapshot());
  const [isRequesting, setIsRequesting] = useState<boolean>(false);
  const [busyCardId, setBusyCardId] = useState<AppPermissionId | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string>('');
  const [hasCompletedAttempt, setHasCompletedAttempt] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    const unsub = subscribePermissionChanges((next) => {
      setSnapshot(next);
    });
    return () => unsub();
  }, [isOpen]);

  if (!isOpen) return null;

  const overview = getWelcomePermissionOverview(snapshot);

  const pendingRuntimeIds = WELCOME_RUNTIME_PERMISSION_IDS.filter((id) => {
    const item = snapshot.items.find((entry) => entry.id === id);
    return (
      item &&
      item.status !== 'Permission Granted' &&
      item.status !== 'Not Required' &&
      item.status !== 'Permanently Denied / Settings Required' &&
      item.status !== 'Restricted by Android' &&
      item.canRequest
    );
  });

  const deniedCards = CORE_PERMISSION_CARDS.filter((card) => {
    if (!card.runtimeId) return false;
    const entry = snapshot.items.find((item) => item.id === card.runtimeId);
    return (
      entry?.status === 'Permission Denied' ||
      entry?.status === 'Permanently Denied / Settings Required'
    );
  });

  const anyNeedsSettings = WELCOME_RUNTIME_PERMISSION_IDS.some(
    (id) => snapshot.items.find((entry) => entry.id === id)?.requiresSettings
  );

  const allRuntimePermissionsGranted = WELCOME_RUNTIME_PERMISSION_IDS.every((id) => {
    const status = snapshot.items.find((entry) => entry.id === id)?.status;
    return status === 'Permission Granted' || status === 'Not Required';
  });

  const finishAndContinueToApp = () => {
    if (!isReviewMode) {
      markFirstLaunchPermissionsCompleted();
    }
    onClose?.();
    onComplete?.();
  };

  const evaluateFlowOutcome = (latestSnap: PermissionSnapshot) => {
    const allReady = WELCOME_RUNTIME_PERMISSION_IDS.every((id) => {
      const status = latestSnap.items.find((entry) => entry.id === id)?.status;
      return status === 'Permission Granted' || status === 'Not Required';
    });

    if (allReady) {
      setFeedbackNotice('');
      if (!isReviewMode) {
        finishAndContinueToApp();
      } else {
        showToast?.('All required feature permissions are enabled.');
      }
      return;
    }

    const deniedList = CORE_PERMISSION_CARDS.filter((card) => {
      if (!card.runtimeId) return false;
      const entry = latestSnap.items.find((item) => item.id === card.runtimeId);
      return (
        entry?.status === 'Permission Denied' ||
        entry?.status === 'Permanently Denied / Settings Required'
      );
    });

    const requiresSettings = WELCOME_RUNTIME_PERMISSION_IDS.some(
      (id) => latestSnap.items.find((entry) => entry.id === id)?.requiresSettings
    );

    if (requiresSettings) {
      setFeedbackNotice(
        'Some permissions were denied or disabled. Tap Open App Settings to enable them, or continue to GAULE Calculator anytime.'
      );
    } else if (deniedList.length > 0) {
      setFeedbackNotice(
        `${deniedList.map((c) => c.heading).join(', ')} not granted yet. You can tap Retry Permission or continue with core calculator features.`
      );
    }
  };

  const handleAllowAllPermissions = async () => {
    playTapSound();
    setFeedbackNotice('');
    setHasCompletedAttempt(true);

    if (pendingRuntimeIds.length === 0) {
      const latest = await refreshPermissionSnapshot();
      setSnapshot(latest);
      evaluateFlowOutcome(latest);
      return;
    }

    setIsRequesting(true);
    try {
      const next = await runWelcomePermissionFlow();
      setSnapshot(next);
      evaluateFlowOutcome(next);
    } finally {
      setIsRequesting(false);
    }
  };

  const handleSinglePermission = async (id: AppPermissionId) => {
    playTapSound();
    setFeedbackNotice('');
    setHasCompletedAttempt(true);
    const current = snapshot.items.find((entry) => entry.id === id);
    if (!current || current.status === 'Permission Granted' || current.status === 'Not Required') {
      return;
    }
    if (current.requiresSettings) {
      const opened = openPermissionSystemSettings(id);
      if (!opened) {
        const msg =
          'Open Android App Settings or your browser site settings to enable this permission, then return here.';
        setFeedbackNotice(msg);
        showToast?.(msg);
      }
      return;
    }
    setBusyCardId(id);
    try {
      const next = await requestSinglePermission(id);
      setSnapshot(next);
      const updated = next.items.find((entry) => entry.id === id);
      if (updated?.status !== 'Permission Granted') {
        const card = CORE_PERMISSION_CARDS.find((c) => c.runtimeId === id);
        if (card) {
          setFeedbackNotice(card.denialReason);
        }
      }
    } finally {
      setBusyCardId(null);
    }
  };

  const handleOpenAppSettings = async () => {
    playTapSound();
    const opened = openPermissionSystemSettings();
    if (!opened) {
      const latest = await refreshPermissionSnapshot();
      setSnapshot(latest);
      const msg =
        'In a web browser, update Camera, Microphone, and Notification permissions from your browser site settings. On Android APK, this opens Android App Settings.';
      setFeedbackNotice(msg);
      showToast?.(msg);
    } else {
      showToast?.('Update permissions in Android Settings, then return to GAULE Calculator.');
    }
  };

  const handleContinueClick = () => {
    playTapSound();
    finishAndContinueToApp();
  };

  const statusRows = [
    {
      id: 'camera' as const,
      label: 'Camera',
      statusText: overview.camera,
      isHealthy: overview.camera === 'Granted',
      icon: Camera,
    },
    {
      id: 'microphone' as const,
      label: 'Microphone',
      statusText: overview.microphone,
      isHealthy: overview.microphone === 'Granted',
      icon: Mic,
    },
    {
      id: 'notifications' as const,
      label: 'Notification',
      statusText: overview.notifications,
      isHealthy: overview.notifications === 'Enabled',
      icon: Bell,
    },
    {
      id: 'vibration' as const,
      label: 'Vibration',
      statusText: overview.vibration,
      isHealthy: overview.vibration === 'Available',
      icon: Vibrate,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[82] bg-[#F1F5FB] dark:bg-[#0D1526] overflow-y-auto pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="allow-permissions-heading"
      data-no-translate="true"
      data-testid="first-launch-permissions-modal"
    >
      <div className="min-h-full w-full max-w-2xl mx-auto px-4 py-5 sm:px-6 sm:py-8 space-y-5">
        {/* Main Header */}
        <header className="rounded-3xl bg-gradient-to-br from-[#133B96] via-[#1D4ED8] to-[#2563EB] text-white p-5 sm:p-7 shadow-lg shadow-[#1D4ED8]/20">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 text-[#6EE7B7]" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="text-xs font-bold uppercase tracking-wider text-[#DBEAFE]">
                GAULE Calculator
              </div>
              <h1
                id="allow-permissions-heading"
                className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white text-balance"
              >
                Allow App Permissions
              </h1>
              <p className="text-xs sm:text-sm text-[#EFF6FF] leading-relaxed">
                Please allow the following permissions to use all app features.
              </p>
            </div>
          </div>
        </header>

        {/* Exactly Four Core Permission Cards */}
        <section aria-label="Required App Permissions" className="grid grid-cols-1 gap-3">
          {CORE_PERMISSION_CARDS.map((card) => {
            const Icon = card.icon;
            const entry = card.runtimeId
              ? snapshot.items.find((item) => item.id === card.runtimeId)
              : undefined;
            const isHealthy =
              card.id === 'vibration'
                ? overview.vibration === 'Available'
                : entry?.status === 'Permission Granted';
            const isDenied =
              entry?.status === 'Permission Denied' ||
              entry?.status === 'Permanently Denied / Settings Required';
            const needsSettings = Boolean(entry?.requiresSettings);

            return (
              <article
                key={card.id}
                data-testid={`why-perm-card-${card.id}`}
                className="rounded-2xl bg-white dark:bg-[#162136] border border-[#DCE5F2] dark:border-[#24344F] p-4 shadow-xs space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#EEF4FF] dark:bg-[#1D2E4F] text-[#1D4ED8] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <h2 className="text-sm font-extrabold tracking-wide text-[#1D4ED8] dark:text-[#93C5FD]">
                        {card.heading}
                      </h2>
                      <p className="text-xs font-semibold text-[#2B3A52] dark:text-[#E2E8F0]">
                        {card.summary}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1 text-xs font-bold shrink-0 ${
                      isHealthy
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {isHealthy ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {card.id === 'vibration'
                        ? overview.vibration
                        : card.id === 'notifications'
                          ? overview.notifications
                          : isHealthy
                            ? 'Granted'
                            : 'Not Granted'}
                    </span>
                  </span>
                </div>

                {card.details && card.details.length > 0 && (
                  <ul
                    className={`${
                      card.details.length > 4
                        ? 'grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1'
                        : 'flex flex-wrap gap-x-4 gap-y-1'
                    } text-xs text-[#4B5B73] dark:text-[#CBD5E1] pl-1`}
                  >
                    {card.details.map((detail) => (
                      <li key={detail} className="flex items-center gap-1.5 min-w-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8] dark:bg-[#60A5FA] shrink-0" />
                        <span className="leading-snug">{detail}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {isDenied && (
                  <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-amber-900 dark:text-amber-200 leading-snug">
                      {card.denialReason}
                    </p>
                    {card.runtimeId && (
                      <button
                        type="button"
                        data-testid={`contextual-allow-${card.id}`}
                        disabled={isRequesting || busyCardId !== null}
                        onClick={() => void handleSinglePermission(card.runtimeId!)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        {busyCardId === card.runtimeId
                          ? 'Checking...'
                          : needsSettings
                            ? 'Open App Settings'
                            : 'Retry Permission'}
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </section>

        {/* Main Action Section */}
        <section
          aria-label="Permission Setup Actions"
          className="rounded-3xl bg-white dark:bg-[#162136] border border-[#DCE5F2] dark:border-[#24344F] p-4 sm:p-5 shadow-xs space-y-2.5 text-center"
        >
          <button
            type="button"
            data-testid="allow-all-permissions-btn"
            disabled={isRequesting || busyCardId !== null}
            onClick={() => void handleAllowAllPermissions()}
            className="w-full min-h-[52px] px-6 py-3 rounded-2xl bg-[#1D4ED8] hover:bg-[#1E40AF] active:scale-[0.99] text-white text-sm sm:text-base font-extrabold shadow-md shadow-[#1D4ED8]/20 transition-all cursor-pointer disabled:opacity-65 flex items-center justify-center gap-2"
          >
            <ShieldCheck className="w-5 h-5 shrink-0" />
            <span>
              {isRequesting
                ? 'Requesting Permissions...'
                : allRuntimePermissionsGranted
                  ? 'All Permissions Granted'
                  : 'Allow All Permissions'}
            </span>
          </button>

          <button
            type="button"
            data-testid="continue-subtitle-btn"
            onClick={handleContinueClick}
            className="w-full min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold text-[#1D4ED8] dark:text-[#93C5FD] hover:bg-[#EEF4FF] dark:hover:bg-[#1E2E4A] transition-colors cursor-pointer"
          >
            Continue to GAULE Calculator
          </button>

          {feedbackNotice && (
            <p
              data-testid="permission-settings-hint"
              className="rounded-xl bg-[#EEF4FF] dark:bg-[#182744] border border-[#CFE0FF] dark:border-[#29406E] px-3.5 py-2.5 text-xs font-medium text-[#1E3A8A] dark:text-[#BFDBFE] leading-relaxed text-left"
            >
              {feedbackNotice}
            </p>
          )}
        </section>

        {/* Permission Status Dashboard */}
        <section
          aria-labelledby="permission-status-dashboard-heading"
          className="rounded-3xl bg-white dark:bg-[#162136] border border-[#DCE5F2] dark:border-[#24344F] p-4 sm:p-5 shadow-xs space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="permission-status-dashboard-heading"
              className="text-base font-extrabold text-[#111C33] dark:text-[#F1F5F9]"
            >
              Permission Status Dashboard
            </h2>
            <span className="text-xs font-medium text-[#4B5B73] dark:text-[#94A3B8]">
              Live device status
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {statusRows.map((row) => {
              const Icon = row.icon;
              return (
                <div
                  key={row.id}
                  data-testid={`perm-status-row-${row.id}`}
                  className="rounded-2xl bg-[#F6F9FE] dark:bg-[#10192B] border border-[#E2EAF6] dark:border-[#23324D] px-3.5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        row.isHealthy
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-[#E5ECF8] dark:bg-[#1B2A44] text-[#3B4C66] dark:text-[#94A3B8]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-xs sm:text-sm font-bold text-[#111C33] dark:text-[#F1F5F9] truncate">
                      {row.label}
                    </span>
                  </div>

                  <span
                    data-testid={`perm-status-value-${row.id}`}
                    className={`inline-flex items-center gap-1.5 text-xs font-extrabold shrink-0 ${
                      row.isHealthy
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {row.isHealthy ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{row.statusText}</span>
                  </span>
                </div>
              );
            })}
          </div>

          {(hasCompletedAttempt || deniedCards.length > 0 || anyNeedsSettings || isReviewMode) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {pendingRuntimeIds.length > 0 && (
                <button
                  type="button"
                  data-testid="retry-permissions-btn"
                  disabled={isRequesting || busyCardId !== null}
                  onClick={() => void handleAllowAllPermissions()}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE8FF] dark:bg-[#1D2F52] dark:hover:bg-[#243B66] text-[#1D4ED8] dark:text-[#BFDBFE] text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <RefreshCw className="w-4 h-4 shrink-0" />
                  <span>Retry Permission</span>
                </button>
              )}

              <button
                type="button"
                data-testid="open-app-settings-btn"
                onClick={() => void handleOpenAppSettings()}
                className={`min-h-[44px] px-4 py-2.5 rounded-xl bg-[#F3F6FB] hover:bg-[#E5ECF7] dark:bg-[#1E293B] dark:hover:bg-[#293548] border border-[#D4DFEF] dark:border-[#334155] text-[#1E293B] dark:text-[#E2E8F0] text-xs font-extrabold transition-colors cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap ${
                  pendingRuntimeIds.length === 0 ? 'sm:col-span-2' : ''
                }`}
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                <span>Open App Settings</span>
              </button>
            </div>
          )}
        </section>

        <p className="text-[11px] text-center text-[#4B5B73] dark:text-[#94A3B8] leading-relaxed px-2">
          Camera and Microphone are used only when you open their respective tools. You can manage permissions anytime in Settings or Android App Settings.
        </p>
      </div>
    </div>
  );
};
