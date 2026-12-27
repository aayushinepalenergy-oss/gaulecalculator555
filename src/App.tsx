/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, useMemo, Suspense } from 'react';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { Lock, Fingerprint, ShieldCheck, Wrench, Sparkles, RefreshCw } from 'lucide-react';
import {
  Language,
  Currency,
  UserProfile,
  ToolCategory,
  ProtectedAppConfig,
  UnifiedNotificationItem,
  UserNotificationRecord,
} from './types';
import {
  setStoredLanguage,
  getStoredCurrency,
  setStoredCurrency,
  getStoredPinnedTools,
  setStoredPinnedTools,
  getStoredRecentTools,
  recordRecentTool,
} from './utils/storage';
import { authManager } from './utils/authManager';
import { isAndroidNativeWebView, isAdminAccessEnabledInCurrentPlatform } from './utils/androidBridge';
import { adminRoleManager, ADMIN_EMAIL } from './utils/adminRoleManager';
import { superAdminAuth } from './utils/superAdminAuth';
import { isDirectAdminRouteUrl } from './utils/interfaceRouter';
import { appConfigManager } from './utils/appConfigManager';
import { admobConfigManager } from './utils/admobConfigManager';
import { goldSilverRateManager } from './utils/goldSilverRateManager';
import { calendarVersionManager } from './utils/calendarVersionManager';
import { directAdsService } from './utils/directAdsService';
import { testConnection } from './firebase/config';
import {
  persistNavigationSession,
  popNavigationView,
  pushNavigationView,
  restoreNavigationSession,
  NavigationSessionState,
} from './utils/navigationSession';
import { loadToolDraft, saveToolDraft } from './utils/toolDraftStorage';
import { ALL_CALCULATORS, getToolName, getToolDesc } from './data/calculatorList';
import { Header } from './components/Header';
import { BottomNav } from './components/BottomNav';
import { OfflineIndicator } from './components/OfflineIndicator';
import { FriendlyErrorBanner } from './components/FriendlyErrorBanner';
import { installGlobalErrorHandlers, sanitizeUserFacingMessage } from './utils/errorSystem';
import { incrementSessionCrashCount, startClientPerfMonitoring } from './utils/perfMonitor';
import { HomeView } from './views/HomeView';
import { WelcomeSplash, WELCOME_SHOWN_SESSION_KEY } from './components/WelcomeSplash';
import { playTapSound } from './utils/audio';
import { useGlobalLanguageTranslator } from './utils/universalTranslator';
import { pick5 } from './utils/i18nHelper';
import { disableSensitiveProductionLogs } from './utils/securityHardening';
import { appLockManager } from './utils/appLockManager';
import { ownerSecurity } from './utils/ownerSecurity';
import { autoPurgeExpiredRecycleBin } from './utils/recycleBinEngine';
import { runScheduledDailyMilkAutoAdd } from './utils/milkManagementStorage';
import { runScheduledByajAutoAdd } from './utils/storage';
import { DeviceLimitConflictState, NewPhoneRestoreState } from './utils/mdmTypes';
import {
  clearPendingDeviceLimitConflict,
  getPendingDeviceLimitConflict,
  registerCurrentDeviceWithServer,
  subscribeDeviceChanges,
} from './utils/deviceManager';
import {
  detectNewPhoneRestoreOpportunity,
  getNewPhoneRestoreState,
  subscribeNewPhoneRestore,
} from './utils/newPhoneRestoreWizard';
import { cloudBackupManager } from './utils/cloudBackupManager';
import { runSafeMdmSchemaMigration } from './utils/schemaMigration';
import { syncEngine } from './firebase/syncEngine';
import { keyEscrowManager } from './security/keyEscrowManager';
import { resumePendingAccountDeletionIfAny } from './utils/accountDataDeletion';
import { getPathForView, resolveRouteFromLocation } from './seo/seoConfig';
import { useSeoMeta } from './seo/useSeoMeta';
import {
  flushOfflineFeedbackQueue,
  getCachedUserFeedbackTickets,
  getOfflineFeedbackQueue,
  getOfflineFollowUpQueue,
  subscribeFeedbackLocalState,
  subscribeMyFeedbackTickets,
} from './utils/feedbackService';
import {
  clearAllUnifiedNotifications,
  deleteSingleUnifiedNotification,
  flushPendingNotificationCloudOps,
  getMergedUnifiedNotifications,
  markAllUnifiedNotificationsRead,
  markUnifiedNotificationRead,
  maybeGenerateDailySummaryNotification,
  subscribeNotificationStore,
  subscribeUserCloudNotifications,
  syncNativeNotificationPreferences,
} from './utils/unifiedNotifications';
import {
  subscribeBroadcastNotificationsForUser,
  subscribeMyAccountGovernance,
} from './utils/userGovernanceClient';
import { notificationEngine } from './utils/notificationEngine';
import { FirstLaunchPermissionsModal } from './components/FirstLaunchPermissionsModal';
import {
  isFirstLaunchPermissionsCompleted,
  markFirstLaunchPermissionsCompleted,
  syncAllPermissions,
} from './utils/permissionManager';
import {
  attachAndroidFcmTokenRefreshHandler,
  registerFcmTokenForUser,
  subscribeForegroundFcmMessages,
  unregisterFcmTokenForUser,
} from './firebase/fcmManager';
import {
  acknowledgeNoticeDelivery,
  flushPendingInstallationRegistration,
  registerOrSyncInstallation,
  syncEligibleInstallationNotices,
} from './utils/installationManager';
import './utils/androidBridge';

// Core tab & top calculator loaders (idle-preloaded after splash for instant first-tap opening)
const loadToolsView = () => import('./views/ToolsView').then((m) => ({ default: m.ToolsView }));
const loadNotebookView = () => import('./views/NotebookView').then((m) => ({ default: m.NotebookView }));
const loadHistoryView = () => import('./views/HistoryView').then((m) => ({ default: m.HistoryView }));
const loadSettingsView = () => import('./views/SettingsView').then((m) => ({ default: m.SettingsView }));
const loadDoodhCalculator = () => import('./components/tools/DoodhCalculator').then((m) => ({ default: m.DoodhCalculator }));
const loadByajCalculator = () => import('./components/tools/ByajCalculator').then((m) => ({ default: m.ByajCalculator }));
const loadPriceWeightCalculator = () => import('./components/tools/PriceWeightCalculator').then((m) => ({ default: m.PriceWeightCalculator }));
const loadGoldSilverCalculator = () => import('./components/tools/GoldSilverCalculator').then((m) => ({ default: m.GoldSilverCalculator }));

// Code-split heavy views & tools with automatic retry so offline/dev chunk fetches never crash ErrorBoundary
const ToolsView = lazyWithRetry(loadToolsView);
const NotebookView = lazyWithRetry(loadNotebookView);
const HistoryView = lazyWithRetry(loadHistoryView);
const SettingsView = lazyWithRetry(loadSettingsView);
const RecycleBinView = lazyWithRetry(() => import('./views/RecycleBinView').then((m) => ({ default: m.RecycleBinView })));
const DataManagerDashboardView = lazyWithRetry(() => import('./views/DataManagerDashboardView').then((m) => ({ default: m.DataManagerDashboardView })));
const VersionHistoryView = lazyWithRetry(() => import('./views/VersionHistoryView').then((m) => ({ default: m.VersionHistoryView })));
const ConnectedDevicesView = lazyWithRetry(() => import('./views/ConnectedDevicesView').then((m) => ({ default: m.ConnectedDevicesView })));
const StorageMonitorView = lazyWithRetry(() => import('./views/StorageMonitorView').then((m) => ({ default: m.StorageMonitorView })));
const BackupRestoreView = lazyWithRetry(() => import('./views/BackupRestoreView').then((m) => ({ default: m.BackupRestoreView })));
const DataMigrationView = lazyWithRetry(() => import('./views/DataMigrationView').then((m) => ({ default: m.DataMigrationView })));
const DoodhCalculator = lazyWithRetry(loadDoodhCalculator);
const ByajCalculator = lazyWithRetry(loadByajCalculator);
const PriceWeightCalculator = lazyWithRetry(loadPriceWeightCalculator);
const GoldSilverCalculator = lazyWithRetry(loadGoldSilverCalculator);
const RamNaamJaapCounter = lazyWithRetry(() => import('./components/tools/RamNaamJaapCounter').then((m) => ({ default: m.RamNaamJaapCounter })));
const KhetJotaiCalculator = lazyWithRetry(() => import('./components/tools/KhetJotaiCalculator').then((m) => ({ default: m.KhetJotaiCalculator })));
const CarBookingManager = lazyWithRetry(() => import('./components/tools/CarBookingManager').then((m) => ({ default: m.CarBookingManager })));
const QrGeneratorTool = lazyWithRetry(() => import('./components/tools/QrGeneratorTool').then((m) => ({ default: m.QrGeneratorTool })));
const QrScannerTool = lazyWithRetry(() => import('./components/tools/QrScannerTool').then((m) => ({ default: m.QrScannerTool })));
const GeneralCalculator = lazyWithRetry(() => import('./components/tools/GeneralCalculator').then((m) => ({ default: m.GeneralCalculator })));
const StartupAnimationModal = lazyWithRetry(() => import('./components/StartupAnimationModal').then((m) => ({ default: m.StartupAnimationModal })));
const ApkInstallModal = lazyWithRetry(() => import('./components/ApkInstallModal').then((m) => ({ default: m.ApkInstallModal })));
const RemindersModal = lazyWithRetry(() => import('./components/RemindersModal').then((m) => ({ default: m.RemindersModal })));
const NavigationDrawer = lazyWithRetry(() => import('./components/NavigationDrawer').then((m) => ({ default: m.NavigationDrawer })));
const UserProfileModal = lazyWithRetry(() => import('./components/auth/UserProfileModal').then((m) => ({ default: m.UserProfileModal })));
const LoginModal = lazyWithRetry(() => import('./components/auth/LoginModal').then((m) => ({ default: m.LoginModal })));
const PrivacyPolicyModal = lazyWithRetry(() => import('./components/privacy/PrivacyPolicyModal').then((m) => ({ default: m.PrivacyPolicyModal })));
const DirectAdRequestModal = lazyWithRetry(() => import('./components/ads/DirectAdRequestModal').then((m) => ({ default: m.DirectAdRequestModal })));
const AdminPanelView = lazyWithRetry(() => import('./views/AdminPanelView').then((m) => ({ default: m.AdminPanelView })));
const SyncStatusModal = lazyWithRetry(() => import('./components/SyncStatusModal').then((m) => ({ default: m.SyncStatusModal })));
const DeviceLimitModal = lazyWithRetry(() => import('./components/DeviceLimitModal').then((m) => ({ default: m.DeviceLimitModal })));
const NewPhoneRestoreModal = lazyWithRetry(() => import('./components/NewPhoneRestoreModal').then((m) => ({ default: m.NewPhoneRestoreModal })));
const PasalMainView = lazyWithRetry(() => import('./hamroPasal/views/PasalMainView').then((m) => ({ default: m.PasalMainView })));
const NotFoundView = lazyWithRetry(() => import('./views/NotFoundView').then((m) => ({ default: m.NotFoundView })));
const PrivacyPolicyView = lazyWithRetry(() => import('./views/PrivacyPolicyView').then((m) => ({ default: m.PrivacyPolicyView })));
const HelpFeedbackModal = lazyWithRetry(() => import('./components/support/HelpFeedbackModal').then((m) => ({ default: m.HelpFeedbackModal })));
const UserNotificationsModal = lazyWithRetry(() => import('./components/UserNotificationsModal').then((m) => ({ default: m.UserNotificationsModal })));

export default function App() {
  const allowAdminPlatform = isAdminAccessEnabledInCurrentPlatform();
  const initialAdminRoute =
    allowAdminPlatform && typeof window !== 'undefined' && isDirectAdminRouteUrl(window.location);
  const initialUser = authManager.getCurrentUser() || authManager.ensureGuestSessionOnLaunch();
  const initialNavSessionRef = useRef<NavigationSessionState | null>(null);
  if (!initialNavSessionRef.current) {
    initialNavSessionRef.current = restoreNavigationSession({
      expectedUid: initialUser?.uid || null,
      allowAdmin: allowAdminPlatform && Boolean(initialUser && !initialUser.isGuest && adminRoleManager.isAuthorizedAdminIdentity(initialUser.email)),
    });
  }

  const initialUrlRoute =
    typeof window !== 'undefined' && !isAndroidNativeWebView()
      ? resolveRouteFromLocation(window.location.pathname, window.location.search)
      : null;

  const [currentView, setCurrentView] = useState<string>(() => {
    if (initialAdminRoute) return 'admin_panel';
    if (initialUrlRoute && window.location.pathname !== '/' && window.location.pathname !== '/index.html') {
      if (initialUrlRoute.view === 'admin_panel' && !allowAdminPlatform) {
        return 'not_found';
      }
      return initialUrlRoute.view;
    }
    return initialNavSessionRef.current!.currentView;
  });
  const [initialToolsSearchQuery, setInitialToolsSearchQuery] = useState<string>(
    () => initialUrlRoute?.searchQuery || ''
  );
  const [isAdminVerified, setIsAdminVerified] = useState<boolean>(() => superAdminAuth.isSessionValid());
  const [isCheckingAdmin, setIsCheckingAdmin] = useState<boolean>(false);
  const [navHistory, setNavHistory] = useState<string[]>(() => initialNavSessionRef.current!.navHistory);
  const [goldSilverInitialMetal, setGoldSilverInitialMetal] = useState<'gold' | 'silver'>(
    () => initialNavSessionRef.current!.goldSilverInitialMetal
  );
  const [language, setLanguage] = useState<Language>(() => {
    setStoredLanguage('en');
    return 'en';
  });
  const activeLanguageRef = useRef<Language>(language);
  activeLanguageRef.current = language;
  const [currency, setCurrency] = useState<Currency>(getStoredCurrency());
  const [pinnedIds, setPinnedIds] = useState<string[]>(getStoredPinnedTools());
  const [recentIds, setRecentIds] = useState<string[]>(getStoredRecentTools());
  const [toolsCategoryFilter, setToolsCategoryFilter] = useState<ToolCategory>(
    () => initialNavSessionRef.current!.toolsCategoryFilter
  );
  const [user, setUser] = useState<UserProfile | null>(initialUser);
  const [accountEpoch, setAccountEpoch] = useState<number>(Date.now());

  // Modals & Drawers
  const [isProfileModalOpen, setIsProfileModalOpen] = useState<boolean>(false);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState<boolean>(false);
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState<boolean>(false);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState<boolean>(false);
  const [feedbackInitialTab, setFeedbackInitialTab] = useState<'submit' | 'tickets'>('submit');
  const [feedbackInitialTicketId, setFeedbackInitialTicketId] = useState<string | null>(null);
  const [feedbackBadgeCount, setFeedbackBadgeCount] = useState<number>(0);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState<boolean>(false);
  const [cloudUserNotifications, setCloudUserNotifications] = useState<UnifiedNotificationItem[]>([]);
  const [adminBroadcasts, setAdminBroadcasts] = useState<UserNotificationRecord[]>([]);
  const [notifTick, setNotifTick] = useState<number>(0);
  const [isDirectAdModalOpen, setIsDirectAdModalOpen] = useState<boolean>(false);
  const [isApkModalOpen, setIsApkModalOpen] = useState<boolean>(false);
  const [is3DModalOpen, setIs3DModalOpen] = useState<boolean>(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [isRemindersOpen, setIsRemindersOpen] = useState<boolean>(false);
  const [isSyncStatusOpen, setIsSyncStatusOpen] = useState<boolean>(false);
  const [deviceLimitConflict, setDeviceLimitConflict] = useState<DeviceLimitConflictState | null>(() =>
    initialUser && !initialUser.isGuest ? getPendingDeviceLimitConflict(initialUser.uid) : null
  );
  const [newPhoneRestoreState, setNewPhoneRestoreState] = useState<NewPhoneRestoreState | null>(() =>
    initialUser && !initialUser.isGuest ? getNewPhoneRestoreState(initialUser.uid) : null
  );
  const [showWelcomeSplash, setShowWelcomeSplash] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') return false;
    } catch {
      // ignore URL query errors
    }
    return true;
  });
  const [showFirstLaunchPermissions, setShowFirstLaunchPermissions] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return !isFirstLaunchPermissionsCompleted();
  });
  const [isGuidedPermissionsOpen, setIsGuidedPermissionsOpen] = useState<boolean>(false);
  const [appConfig, setAppConfig] = useState<ProtectedAppConfig>(() => appConfigManager.getConfig());
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isAppLocked, setIsAppLocked] = useState<boolean>(
    () => appLockManager.isAppLockEnabled() && Boolean(authManager.getCurrentUser())
  );
  const [lockPinInput, setLockPinInput] = useState<string>('');
  const [lockError, setLockError] = useState<string>('');
  const [isUnlockingBio, setIsUnlockingBio] = useState<boolean>(false);

  const prevUidRef = useRef<string | null>(initialUser?.uid || null);
  const navStateRef = useRef<{ currentView: string; navHistory: string[] }>({
    currentView,
    navHistory,
  });
  navStateRef.current = { currentView, navHistory };
  const hiddenAtRef = useRef<number | null>(null);

  const performLogout = async () => {
    const active = authManager.getCurrentUser();
    if (active && !active.isGuest) {
      await unregisterFcmTokenForUser(active.uid).catch(() => {});
      await authManager.logout();
      showToast(
        pick5(language, {
          en: 'Signed out successfully. Your data is safe.',
          hi: 'सफलतापूर्वक लॉगआउट हो गया। आपका डेटा सुरक्षित है।',
          ne: 'सफलतापूर्वक लगआउट भयो। तपाईंको डेटा सुरक्षित छ।',
          bho: 'सफलतापूर्वक लॉगआउट भइल। रउआ डेटा सुरक्षित बा।',
          mai: 'सफलतापूर्वक लॉगआउट भेल। अहाँक डेटा सुरक्षित अछि।',
        })
      );
    } else {
      // Guest user: never wipe local data silently; open Login/Switch Account screen safely
      showToast(
        pick5(language, {
          en: 'Sign in to switch accounts. Your data is safe.',
          hi: 'खाता बदलने के लिए लॉगिन चुनें। आपका डेटा सुरक्षित है।',
          ne: 'खाता फेर्न लगइन छान्नुहोस्। तपाईंको डेटा सुरक्षित छ।',
          bho: 'खाता बदले खातिर लॉगिन चुनीं। रउआ डेटा सुरक्षित बा।',
          mai: 'खाता बदलबाक लेल लॉगिन चुनू। अहाँक डेटा सुरक्षित अछि।',
        })
      );
    }
    setIsProfileModalOpen(false);
    setIsDrawerOpen(false);
    setIsLoginModalOpen(true);
  };

  const handleLogout = async () => {
    await performLogout();
  };

  useEffect(() => {
    disableSensitiveProductionLogs();
    appLockManager.applyNativeScreenSecurityOnLaunch();
    installGlobalErrorHandlers();
    const onWindowCrash = () => incrementSessionCrashCount();
    window.addEventListener('error', onWindowCrash);
    const stopPerfMonitoring = startClientPerfMonitoring();
    const unsubAndroidFcmRefresh = attachAndroidFcmTokenRefreshHandler(() =>
      authManager.getCurrentUser()
    );
    const startupTimer = setTimeout(() => {
      const runCloudBootSync = () => {
        appConfigManager.startCloudSync();
        goldSilverRateManager.startCloudSync();
        admobConfigManager.startCloudSync();
        calendarVersionManager.startCloudSync();
        directAdsService.startCloudSync();
        void appConfigManager.refreshFromCloud();
        void goldSilverRateManager.refreshFromCloud();
        void admobConfigManager.refreshFromCloud(false);
        const bootUser = authManager.getCurrentUser();
        void flushPendingInstallationRegistration()
          .then(() =>
            registerOrSyncInstallation({
              uid: bootUser && !bootUser.isGuest ? bootUser.uid : null,
              isGuest: !bootUser || Boolean(bootUser.isGuest),
              force: false,
            })
          )
          .then(() => syncEligibleInstallationNotices(bootUser?.uid))
          .catch(() => {});
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          void testConnection().catch(() => {});
          void flushOfflineFeedbackQueue().catch(() => {});
        }
      };

      const runPart2Maintenance = async (targetUser: UserProfile | null, triggerSync = false) => {
        if (!targetUser?.uid) return;
        runSafeMdmSchemaMigration(targetUser.uid);
        runScheduledDailyMilkAutoAdd();
        runScheduledByajAutoAdd();
        void autoPurgeExpiredRecycleBin(targetUser.uid);
        if (!targetUser.isGuest) {
          void resumePendingAccountDeletionIfAny(targetUser.uid).catch(() => {});
          const devRes = await registerCurrentDeviceWithServer(targetUser.uid).catch(() => null);
          if (devRes?.limitReached && devRes.conflict) {
            setDeviceLimitConflict(devRes.conflict);
          }
          await keyEscrowManager.publishCurrentDevicePublicKey(targetUser.uid).catch(() => null);
          await keyEscrowManager.tryAutoUnlockFromDeviceGrant(targetUser.uid).catch(() => null);
          await keyEscrowManager.authorizePendingDevicesWithEncryptedGrants(targetUser.uid).catch(() => null);
          const restoreOpp = await detectNewPhoneRestoreOpportunity(targetUser.uid).catch(() => null);
          if (restoreOpp && !restoreOpp.dismissed && restoreOpp.step !== 'completed') {
            setNewPhoneRestoreState(restoreOpp);
          }
          if (triggerSync) {
            void syncEngine.flushPendingQueue(targetUser.uid).catch(() => {});
          }
          void cloudBackupManager.maybeRunAutomaticBackup(targetUser.uid, 'auto_24h').catch(() => {});
        }
      };

      const runPurge = () => {
        const current = authManager.getCurrentUser();
        void runPart2Maintenance(current, false);
      };
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(() => {
          runCloudBootSync();
          runPurge();
        });
      } else {
        runCloudBootSync();
        runPurge();
      }
    }, 600);

    const unsubConfig = appConfigManager.subscribe((cfg) => {
      setAppConfig(cfg);
    });

    const unsubAuth = authManager.subscribe((activeUser) => {
      const resolvedUser =
        activeUser ||
        (authManager.didExplicitSignOut() ? null : authManager.ensureGuestSessionOnLaunch());
      const prevUid = prevUidRef.current;
      const nextUid = resolvedUser?.uid || null;
      const uidChanged = nextUid !== prevUid;
      prevUidRef.current = nextUid;

      setUser(resolvedUser);

      if (uidChanged) {
        setPinnedIds(getStoredPinnedTools());
        setRecentIds(getStoredRecentTools());
        setCurrency(getStoredCurrency());
        setStoredLanguage(activeLanguageRef.current);
        setAccountEpoch(Date.now());
        setDeviceLimitConflict(
          resolvedUser && !resolvedUser.isGuest ? getPendingDeviceLimitConflict(resolvedUser.uid) : null
        );
        setNewPhoneRestoreState(
          resolvedUser && !resolvedUser.isGuest ? getNewPhoneRestoreState(resolvedUser.uid) : null
        );

        if (resolvedUser) {
          runSafeMdmSchemaMigration(resolvedUser.uid);
          runScheduledDailyMilkAutoAdd();
          runScheduledByajAutoAdd();
          void autoPurgeExpiredRecycleBin(resolvedUser.uid);
          if (!resolvedUser.isGuest) {
            void resumePendingAccountDeletionIfAny(resolvedUser.uid).catch(() => {});
            void registerCurrentDeviceWithServer(resolvedUser.uid).then((devRes) => {
              if (devRes.limitReached && devRes.conflict) {
                setDeviceLimitConflict(devRes.conflict);
              }
            });
            void keyEscrowManager
              .publishCurrentDevicePublicKey(resolvedUser.uid)
              .then(() => keyEscrowManager.tryAutoUnlockFromDeviceGrant(resolvedUser.uid))
              .then(() => keyEscrowManager.authorizePendingDevicesWithEncryptedGrants(resolvedUser.uid))
              .catch(() => {});
            void detectNewPhoneRestoreOpportunity(resolvedUser.uid).then((opp) => {
              if (opp && !opp.dismissed && opp.step !== 'completed') {
                setNewPhoneRestoreState(opp);
              }
            });
            void cloudBackupManager.maybeRunAutomaticBackup(resolvedUser.uid, 'auto_24h').catch(() => {});
          }
        }
        // Preserve original server registeredAt across Guest, Google login, Logout, and Account Switch
        void registerOrSyncInstallation({
          uid: resolvedUser && !resolvedUser.isGuest ? resolvedUser.uid : null,
          isGuest: !resolvedUser || Boolean(resolvedUser.isGuest),
          force: true,
        })
          .then(() => syncEligibleInstallationNotices(resolvedUser?.uid))
          .catch(() => {});
      }
    });

    const unsubDeviceChanges = subscribeDeviceChanges(() => {
      const current = authManager.getCurrentUser();
      if (current && !current.isGuest) {
        setDeviceLimitConflict(getPendingDeviceLimitConflict(current.uid));
      }
    });

    const unsubRestoreWizard = subscribeNewPhoneRestore(() => {
      const current = authManager.getCurrentUser();
      if (current && !current.isGuest) {
        setNewPhoneRestoreState(getNewPhoneRestoreState(current.uid));
      }
    });

    let wasOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const handleOfflineEvent = () => {
      wasOffline = true;
    };
    const handleOnlineRecovery = () => {
      const current = authManager.getCurrentUser();
      if (wasOffline) {
        wasOffline = false;
      }
      void flushOfflineFeedbackQueue().catch(() => {});
      void flushPendingInstallationRegistration()
        .then(() =>
          registerOrSyncInstallation({
            uid: current && !current.isGuest ? current.uid : null,
            isGuest: !current || Boolean(current.isGuest),
            force: false,
          })
        )
        .then(() => syncEligibleInstallationNotices(current?.uid))
        .catch(() => {});
      if (current?.uid) {
        void flushPendingNotificationCloudOps(current.uid).catch(() => {});
      }
      if (current && !current.isGuest) {
        void registerFcmTokenForUser(current.uid).catch(() => {});
        void resumePendingAccountDeletionIfAny(current.uid).catch(() => {});
        void keyEscrowManager
          .publishCurrentDevicePublicKey(current.uid)
          .then(() => keyEscrowManager.tryAutoUnlockFromDeviceGrant(current.uid))
          .then(() => keyEscrowManager.authorizePendingDevicesWithEncryptedGrants(current.uid))
          .catch(() => {});
        void syncEngine.flushPendingQueue(current.uid).catch(() => {});
        void cloudBackupManager.maybeRunAutomaticBackup(current.uid, 'auto_24h').catch(() => {});
      }
    };
    window.addEventListener('offline', handleOfflineEvent);
    window.addEventListener('online', handleOnlineRecovery);
    const prevAndroidConnHandler = (window as any).onAndroidConnectivityChanged;
    const wrappedAndroidConnHandler = (online: boolean) => {
      try {
        prevAndroidConnHandler?.(online);
      } catch {}
      if (online) {
        handleOnlineRecovery();
      } else {
        wasOffline = true;
      }
    };
    (window as any).onAndroidConnectivityChanged = wrappedAndroidConnHandler;

    const unsubRole = adminRoleManager.subscribe(() => {
      setIsAdminVerified(superAdminAuth.isSessionValid());
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        const current = authManager.getCurrentUser();
        runScheduledDailyMilkAutoAdd();
        runScheduledByajAutoAdd();
        syncAllPermissions();
        notificationEngine.consumePendingNativeReminderActions();
        notificationEngine.processDueReminders(current?.uid);
        notificationEngine.syncNativeReminders();
        syncNativeNotificationPreferences(current?.uid);
        maybeGenerateDailySummaryNotification(current?.uid);
        void autoPurgeExpiredRecycleBin(current?.uid);
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          void flushOfflineFeedbackQueue().catch(() => {});
          void flushPendingInstallationRegistration()
            .then(() => syncEligibleInstallationNotices(current?.uid))
            .catch(() => {});
          if (current?.uid) {
            void flushPendingNotificationCloudOps(current.uid).catch(() => {});
          }
        }
        if (current && !current.isGuest && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          void authManager.applyOperationalHeartbeat(current).catch(() => {});
          void resumePendingAccountDeletionIfAny(current.uid).catch(() => {});
          void syncEngine.flushPendingQueue(current.uid).catch(() => {});
          void cloudBackupManager.maybeRunAutomaticBackup(current.uid, 'auto_24h').catch(() => {});
        }
        void appConfigManager.refreshFromCloud();
        void goldSilverRateManager.refreshFromCloud();
        void admobConfigManager.refreshFromCloud(false);
        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (
          hiddenAt &&
          Date.now() - hiddenAt >= appLockManager.getIdleLockThresholdMs() &&
          appLockManager.isAppLockEnabled() &&
          authManager.getCurrentUser()
        ) {
          setLockPinInput('');
          setLockError('');
          setIsAppLocked(true);
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const milkAutoAddInterval = setInterval(() => {
      runScheduledDailyMilkAutoAdd();
      runScheduledByajAutoAdd();
      const current = authManager.getCurrentUser();
      notificationEngine.processDueReminders(current?.uid);
      maybeGenerateDailySummaryNotification(current?.uid);
      const saveData = Boolean((navigator as any)?.connection?.saveData);
      if (
        current &&
        !current.isGuest &&
        !saveData &&
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
        const summary = syncEngine.getStatusSummary(current.uid);
        if (summary.pending > 0 || summary.failed > 0) {
          void syncEngine.flushPendingQueue(current.uid).catch(() => {});
        }
      }
    }, 30_000);

    return () => {
      clearTimeout(startupTimer);
      clearInterval(milkAutoAddInterval);
      stopPerfMonitoring();
      window.removeEventListener('error', onWindowCrash);
      window.removeEventListener('offline', handleOfflineEvent);
      window.removeEventListener('online', handleOnlineRecovery);
      if ((window as any).onAndroidConnectivityChanged === wrappedAndroidConnHandler) {
        (window as any).onAndroidConnectivityChanged = prevAndroidConnHandler;
      }
      unsubAndroidFcmRefresh();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubConfig();
      unsubAuth();
      unsubDeviceChanges();
      unsubRestoreWizard();
      unsubRole();
    };
  }, []);

  // Automatically verify Admin access on Web when signed in as the authorized Admin email
  useEffect(() => {
    if (!allowAdminPlatform || !user || user.isGuest || !adminRoleManager.isAuthorizedAdminIdentity(user.email)) {
      setIsAdminVerified(false);
      setIsCheckingAdmin(false);
      return;
    }
    let cancelled = false;
    setIsCheckingAdmin(true);
    void adminRoleManager
      .verifyAndSyncRole(user)
      .then((role) => {
        if (cancelled) return;
        if (role === 'admin') {
          superAdminAuth.syncSessionFromRoleManager();
          setIsAdminVerified(true);
        } else {
          setIsAdminVerified(false);
        }
      })
      .finally(() => {
        if (!cancelled) setIsCheckingAdmin(false);
      });
    return () => {
      cancelled = true;
    };
  }, [allowAdminPlatform, user?.uid, user?.email, user?.isGuest]);

  // Monitor user's Support/Feedback tickets for unread Admin replies & queued offline items
  useEffect(() => {
    const uid = user?.uid || '';
    const updateCount = (liveTickets?: { unreadByUser?: boolean }[]) => {
      const tickets = liveTickets ?? (uid ? getCachedUserFeedbackTickets(uid) : []);
      const unreadReplies = tickets.filter((t) => Boolean(t.unreadByUser)).length;
      const pendingOffline =
        getOfflineFeedbackQueue(uid).length + getOfflineFollowUpQueue(uid).length;
      setFeedbackBadgeCount(unreadReplies + pendingOffline);
    };
    updateCount();

    const unsubLocal = subscribeFeedbackLocalState(() => updateCount());
    const unsubLive = subscribeMyFeedbackTickets((tickets, newlyReplied) => {
      updateCount(tickets);
      if (newlyReplied) {
        const safeMsg = sanitizeUserFacingMessage(
          `Support reply received for ${newlyReplied.ticketId}`,
          'toast',
          activeLanguageRef.current
        );
        setToastMessage(safeMsg);
        setTimeout(() => {
          setToastMessage(null);
        }, 3500);
      }
    }, uid);

    return () => {
      unsubLocal();
      unsubLive();
    };
  }, [user?.uid]);

  // Unified Notifications: subscribe local store, per-user cloud subcollection, broadcasts, FCM, & reminders
  useEffect(() => {
    const uid = user?.uid || 'guest_local';
    notificationEngine.consumePendingNativeReminderActions();
    notificationEngine.processDueReminders(uid);
    notificationEngine.syncNativeReminders();
    syncNativeNotificationPreferences(uid);
    maybeGenerateDailySummaryNotification(uid);

    const unsubStore = subscribeNotificationStore(() => {
      setNotifTick((t) => t + 1);
    });
    const unsubCloud = subscribeUserCloudNotifications(uid, setCloudUserNotifications);
    const unsubBroadcasts = subscribeBroadcastNotificationsForUser(uid, setAdminBroadcasts);

    let unsubGov = () => {};
    let unsubFcm = () => {};
    if (user && !user.isGuest) {
      void flushPendingNotificationCloudOps(uid).catch(() => {});
      void registerFcmTokenForUser(uid).catch(() => {});
      unsubFcm = subscribeForegroundFcmMessages(uid);
      unsubGov = subscribeMyAccountGovernance(uid, () => {});
    }

    return () => {
      unsubStore();
      unsubCloud();
      unsubBroadcasts();
      unsubGov();
      unsubFcm();
    };
  }, [user?.uid, user?.isGuest]);

  const unifiedNotifications = useMemo(
    () => getMergedUnifiedNotifications(user?.uid, cloudUserNotifications, adminBroadcasts),
    [user?.uid, cloudUserNotifications, adminBroadcasts, notifTick]
  );

  const unreadNotificationCount = useMemo(
    () => unifiedNotifications.filter((n) => !n.isRead).length,
    [unifiedNotifications]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const deepTicket = params.get('notification_ticket');
      const openNotifs = params.get('open_notifications');
      if (deepTicket) {
        setFeedbackInitialTab('tickets');
        setFeedbackInitialTicketId(deepTicket);
        setIsFeedbackModalOpen(true);
      } else if (openNotifs === '1') {
        setIsNotificationsOpen(true);
      }
    } catch {}
  }, []);

  // Persist current tool/view and navigation history across temporary interruptions
  useEffect(() => {
    if (currentView !== 'not_found') {
      persistNavigationSession({
        currentView,
        navHistory,
        goldSilverInitialMetal,
        toolsCategoryFilter,
        ownerUid: user?.uid || null,
        updatedAt: Date.now(),
      });
    }
    admobConfigManager.notifyScreen(currentView);
  }, [currentView, navHistory, goldSilverInitialMetal, toolsCategoryFilter, user?.uid]);

  // Synchronize page-specific SEO metadata, canonical URL, robots & JSON-LD
  useSeoMeta(currentView, language);

  // Global full-APK + saved-data language translation
  useGlobalLanguageTranslator(language);

  // Idle-preload core bottom tabs and top Home calculators after splash/permissions disappear
  useEffect(() => {
    if (showWelcomeSplash || showFirstLaunchPermissions || typeof window === 'undefined') return;
    let cancelled = false;
    const loaders = [
      loadToolsView,
      loadNotebookView,
      loadHistoryView,
      loadSettingsView,
      loadDoodhCalculator,
      loadByajCalculator,
      loadPriceWeightCalculator,
      loadGoldSilverCalculator,
    ];
    let index = 0;
    let timerId: number | null = null;
    let idleId: number | null = null;
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const scheduleNext = () => {
      if (cancelled || index >= loaders.length) return;
      const run = () => {
        if (cancelled || index >= loaders.length) return;
        const loader = loaders[index++];
        loader().catch(() => {
          // Ignore prefetch errors; lazyWithRetry handles actual navigation
        }).finally(() => {
          if (!cancelled && index < loaders.length) {
            timerId = window.setTimeout(scheduleNext, 180);
          }
        });
      };
      if (w.requestIdleCallback) {
        idleId = w.requestIdleCallback(run, { timeout: 1200 });
      } else {
        timerId = window.setTimeout(run, 120);
      }
    };

    timerId = window.setTimeout(scheduleNext, 350);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (idleId !== null && w.cancelIdleCallback) w.cancelIdleCallback(idleId);
    };
  }, [showWelcomeSplash, showFirstLaunchPermissions]);

  // Keep latest modal & navigation state accessible to Android hardware Back button
  const backContextRef = useRef<{
    currentView: string;
    canCloseLogin: boolean;
    closeTopModalIfOpen: () => boolean;
    goBack: () => void;
  }>({
    currentView: 'home',
    canCloseLogin: false,
    closeTopModalIfOpen: () => false,
    goBack: () => {},
  });

  backContextRef.current = {
    currentView,
    canCloseLogin: true,
    closeTopModalIfOpen: () => {
      if (showFirstLaunchPermissions) {
        markFirstLaunchPermissionsCompleted();
        setShowFirstLaunchPermissions(false);
        setShowWelcomeSplash(false);
        return true;
      }
      if (isGuidedPermissionsOpen) { setIsGuidedPermissionsOpen(false); return true; }
      if (showWelcomeSplash) {
        try {
          sessionStorage.setItem(WELCOME_SHOWN_SESSION_KEY, '1');
        } catch {
          // ignore
        }
        setShowWelcomeSplash(false);
        return true;
      }
      if (isNotificationsOpen) { setIsNotificationsOpen(false); return true; }
      if (isFeedbackModalOpen) { setIsFeedbackModalOpen(false); setFeedbackInitialTicketId(null); return true; }
      if (isPrivacyModalOpen) { setIsPrivacyModalOpen(false); return true; }
      if (isDirectAdModalOpen) { setIsDirectAdModalOpen(false); return true; }
      if (isSyncStatusOpen) { setIsSyncStatusOpen(false); return true; }
      if (isProfileModalOpen) { setIsProfileModalOpen(false); return true; }
      if (isRemindersOpen) { setIsRemindersOpen(false); return true; }
      if (isApkModalOpen) { setIsApkModalOpen(false); return true; }
      if (is3DModalOpen) { setIs3DModalOpen(false); return true; }
      if (isDrawerOpen) { setIsDrawerOpen(false); return true; }
      return false;
    },
    goBack: () => {
      const next = popNavigationView(navStateRef.current);
      setNavHistory(next.navHistory);
      setCurrentView(next.currentView);
      if (!isAndroidNativeWebView()) {
        try {
          window.history.replaceState({ ghauleView: next.currentView }, '', getPathForView(next.currentView));
        } catch {
          // ignore history error
        }
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
  };

  useEffect(() => {
    window.__ghauleHandleBackPress = (): boolean => {
      const ctx = backContextRef.current;
      if (ctx.closeTopModalIfOpen()) {
        return true;
      }
      const ev = new CustomEvent('ghaule-hardware-back', { cancelable: true });
      const notCancelled = window.dispatchEvent(ev);
      if (!notCancelled || ev.defaultPrevented) {
        return true;
      }
      if (ctx.currentView !== 'home') {
        ctx.goBack();
        return true;
      }
      return false;
    };

    const handlePopState = (event: PopStateEvent) => {
      if (isAndroidNativeWebView()) return;
      const ctx = backContextRef.current;
      if (ctx.closeTopModalIfOpen()) {
        try {
          window.history.pushState({ ghauleView: ctx.currentView }, '', getPathForView(ctx.currentView));
        } catch {
          // ignore history error
        }
        return;
      }
      const ev = new CustomEvent('ghaule-hardware-back', { cancelable: true });
      const notCancelled = window.dispatchEvent(ev);
      if (!notCancelled || ev.defaultPrevented) {
        try {
          window.history.pushState({ ghauleView: ctx.currentView }, '', getPathForView(ctx.currentView));
        } catch {
          // ignore history error
        }
        return;
      }
      const stateView = (event.state as { ghauleView?: string } | null)?.ghauleView;
      if (stateView) {
        setCurrentView(stateView);
        window.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      const resolved = resolveRouteFromLocation(window.location.pathname, window.location.search);
      setCurrentView(resolved.view);
      if (resolved.searchQuery !== undefined) {
        setInitialToolsSearchQuery(resolved.searchQuery || '');
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      delete window.__ghauleHandleBackPress;
    };
  }, []);

  // Sync state to storage
  const handleLanguageChange = (lang: Language) => {
    setLanguage(lang);
    setStoredLanguage(lang);
  };

  const handleCurrencyChange = (curr: Currency) => {
    setCurrency(curr);
    setStoredCurrency(curr);
  };

  const handleTogglePin = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    playTapSound();
    let updated: string[];
    if (pinnedIds.includes(id)) {
      updated = pinnedIds.filter((p) => p !== id);
    } else {
      updated = [...pinnedIds, id];
    }
    setPinnedIds(updated);
    setStoredPinnedTools(updated);
    showToast(
      updated.includes(id)
        ? language === 'en'
          ? 'Pinned to Home screen (★)'
          : language === 'hi'
          ? 'होम स्क्रीन पर जोड़ा गया (★)'
          : language === 'bho'
          ? 'होम स्क्रीन पर जोड़ल गइल (★)'
          : language === 'mai'
          ? 'होम स्क्रीन पर जोड़ल गेल (★)'
          : 'होम स्क्रिनमा थपियो (★)'
        : language === 'en'
        ? 'Removed from Home screen'
        : language === 'hi'
        ? 'होम स्क्रीन से हटाया गया'
        : language === 'bho'
        ? 'होम स्क्रीन से हटावल गइल'
        : language === 'mai'
        ? 'होम स्क्रीन सँ हटाओल गेल'
        : 'होम स्क्रिनबाट हटाइयो'
    );
  };

  const isAuthorizedAdminUser = Boolean(
    allowAdminPlatform &&
      user &&
      !user.isGuest &&
      adminRoleManager.isAuthorizedAdminIdentity(user.email)
  );

  const triggerAdminVerification = async (targetUser: UserProfile | null) => {
    if (!allowAdminPlatform || !targetUser || targetUser.isGuest || !adminRoleManager.isAuthorizedAdminIdentity(targetUser.email)) {
      return;
    }
    setIsCheckingAdmin(true);
    try {
      const role = await adminRoleManager.verifyAndSyncRole(targetUser);
      if (role === 'admin') {
        superAdminAuth.syncSessionFromRoleManager();
        setIsAdminVerified(true);
      } else {
        setIsAdminVerified(false);
      }
    } finally {
      setIsCheckingAdmin(false);
    }
  };

  const openAdminPanel = () => {
    if (!allowAdminPlatform) return;
    if (!user || user.isGuest) {
      setIsLoginModalOpen(true);
      showToast(
        pick5(language, {
          en: 'Please sign in with Google to open Admin Panel.',
          hi: 'Admin Panel के लिए कृपया Google से लॉगिन करें।',
          ne: 'Admin Panel का लागि कृपया Google बाट लगइन गर्नुहोस्।',
          bho: 'Admin Panel खातिर कृपया Google से लॉगिन करीं।',
          mai: 'Admin Panel लेल कृपया Google सँ लॉगिन करू।',
        })
      );
      return;
    }
    if (!adminRoleManager.isAuthorizedAdminIdentity(user.email)) {
      showToast(
        pick5(language, {
          en: 'Access Denied: Only an authorized Admin account can open this.',
          hi: 'Access Denied: केवल अधिकृत Admin खाता ही खोल सकता है।',
          ne: 'Access Denied: केवल अधिकृत Admin खाताले मात्र खोल्न सक्छ।',
          bho: 'Access Denied: केवल अधिकृत Admin खाता ही खोल सकेला।',
          mai: 'Access Denied: केवल अधिकृत Admin खाता मात्र खोलि सकैत अछि।',
        })
      );
      return;
    }
    if (!isAdminVerified) {
      void triggerAdminVerification(user);
    }
    navigateTo('admin_panel');
  };

  const navigateTo = (view: string) => {
    if (view === 'bank_investment') {
      return;
    }
    if (view === 'hamro_pasal' && appConfig.features.disableHamroPasal) {
      showToast('Hamro Pasal is temporarily disabled by Admin.');
      return;
    }
    if (view === 'admin_panel' && !isAuthorizedAdminUser) {
      return;
    }
    if (view === currentView) return;
    const next = pushNavigationView(navStateRef.current, view);
    setNavHistory(next.navHistory);
    setCurrentView(next.currentView);
    if (!isAndroidNativeWebView()) {
      try {
        window.history.pushState({ ghauleView: next.currentView }, '', getPathForView(next.currentView));
      } catch {
        // ignore browser history errors
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleBack = () => {
    const next = popNavigationView(navStateRef.current);
    setNavHistory(next.navHistory);
    setCurrentView(next.currentView);
    if (!isAndroidNativeWebView()) {
      try {
        window.history.replaceState({ ghauleView: next.currentView }, '', getPathForView(next.currentView));
      } catch {
        // ignore browser history errors
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleSelectTool = (toolId: string, initialMetal?: 'gold' | 'silver') => {
    if (initialMetal) {
      setGoldSilverInitialMetal(initialMetal);
      const existing = loadToolDraft<Record<string, unknown>>('gold-silver');
      if (existing && existing.metal !== initialMetal) {
        saveToolDraft('gold-silver', {
          ...existing,
          metal: initialMetal,
          hasCustomRate: false,
          selectedPurity: initialMetal === 'gold' ? '24K' : '999',
          rateBasePurity: initialMetal === 'gold' ? '24K' : '999',
        });
      }
    } else if (toolId === 'gold-silver') {
      setGoldSilverInitialMetal('gold');
    }
    if (toolId === 'car-booking') {
      setRecentIds(recordRecentTool(toolId));
      navigateTo('notebook_car');
      return;
    }
    setRecentIds(recordRecentTool(toolId));
    navigateTo(`tool_${toolId}`);
  };

  const languageRef = useRef<Language>(language);
  languageRef.current = language;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    const rawText =
      typeof msg === 'string'
        ? msg
        : typeof (msg as any)?.message === 'string'
        ? (msg as any).message
        : String(msg ?? '');
    const safeMsg = sanitizeUserFacingMessage(rawText, 'toast', languageRef.current);
    setToastMessage(safeMsg);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 3000);
  }, []);

  const handleOpenUnifiedNotification = useCallback(
    (item: UnifiedNotificationItem) => {
      void markUnifiedNotificationRead(item.notificationId, user?.uid);
      if (item.notificationId.startsWith('ann_')) {
        const annId = item.relatedRecordId || item.notificationId.slice(4);
        if (annId) void acknowledgeNoticeDelivery(annId, 'read');
      }
      setIsNotificationsOpen(false);

      const mod = item.relatedModule;
      switch (mod) {
        case 'support_chat': {
          const ticketId = item.conversationId || item.relatedRecordId || null;
          setFeedbackInitialTab('tickets');
          setFeedbackInitialTicketId(ticketId);
          setIsFeedbackModalOpen(true);
          return;
        }
        case 'reminders':
          setIsRemindersOpen(true);
          return;
        case 'sync':
          setIsSyncStatusOpen(true);
          return;
        case 'backup':
          navigateTo('backup_restore');
          return;
        case 'storage':
          navigateTo('storage_monitor');
          return;
        case 'devices':
          navigateTo('connected_devices');
          return;
        case 'settings':
          navigateTo('settings');
          return;
        case 'security':
          if (item.type === 'new_device_login' || item.type === 'account_access_alert') {
            navigateTo('connected_devices');
          } else if (item.type === 'security_settings_changed') {
            navigateTo('settings');
          } else if (user && !user.isGuest) {
            setIsProfileModalOpen(true);
          } else {
            navigateTo('settings');
          }
          return;
        case 'milk_management':
          navigateTo('notebook_dudh');
          return;
        case 'car_booking':
          navigateTo('notebook_car');
          return;
        case 'hamro_pasal':
          if (appConfig.features.disableHamroPasal) {
            showToast('Hamro Pasal is temporarily disabled by Admin.');
            return;
          }
          navigateTo('hamro_pasal');
          return;
        case 'byaj':
          handleSelectTool('byaj');
          return;
        case 'tractor':
          handleSelectTool('khet-jotai');
          return;
        case 'gold_silver':
          handleSelectTool('gold-silver');
          return;
        case 'calendar':
          handleSelectTool('nepali-patro');
          return;
        case 'khata':
          handleSelectTool('smart-khata');
          return;
        case 'invoice_maker':
          handleSelectTool('shop-billing');
          return;
        case 'bank_investment':
          handleSelectTool('emi');
          return;
        case 'income_expense':
        case 'notebook':
          navigateTo('notebook');
          return;
        case 'tools':
          navigateTo('tools');
          return;
        case 'home':
        default:
          if (item.relatedRecordId && !item.type.startsWith('announcement')) {
            navigateTo('notebook');
          } else {
            navigateTo('home');
          }
      }
    },
    [user, appConfig.features.disableHamroPasal, showToast]
  );


  // Handle native Android tray notification deep-links (cold start & onNewIntent)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleNativePayload = (rawJson: string | Record<string, unknown>) => {
      try {
        const parsed =
          typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
        if (!parsed || typeof parsed !== 'object') return;
        const notifId = String((parsed as any).notificationId || '');
        if (notifId) {
          void markUnifiedNotificationRead(notifId, user?.uid);
        }
        const annId = String(
          (parsed as any).announcementId || (notifId.startsWith('ann_') ? notifId.slice(4) : '')
        );
        if (annId) {
          void acknowledgeNoticeDelivery(annId, 'read');
        }
        const mod = String((parsed as any).relatedModule || '');
        const recId = (parsed as any).relatedRecordId ? String((parsed as any).relatedRecordId) : null;
        const convId = (parsed as any).conversationId ? String((parsed as any).conversationId) : null;
        const nType = String((parsed as any).type || 'official_announcement') as any;

        if (!mod || mod === 'notifications') {
          setIsNotificationsOpen(true);
          return;
        }
        handleOpenUnifiedNotification({
          notificationId: notifId || `native_${Date.now()}`,
          ownerUid: user?.uid || 'guest_local',
          title: String((parsed as any).title || ''),
          message: String((parsed as any).message || ''),
          type: nType,
          createdAt: Date.now(),
          readAt: Date.now(),
          isRead: true,
          relatedModule: mod,
          relatedRecordId: recId,
          conversationId: convId,
          deliveryStatus: 'read',
          expiryAt: null,
        });
      } catch {}
    };

    (window as any).__ghauleOpenNotificationFromNative = handleNativePayload;
    try {
      const initialJson = (window as any).AndroidNotifications?.getInitialNotificationIntentJson?.();
      if (initialJson) {
        handleNativePayload(String(initialJson));
      }
    } catch {}

    return () => {
      delete (window as any).__ghauleOpenNotificationFromNative;
    };
  }, [handleOpenUnifiedNotification, user?.uid]);

  // 100% Pure Offline Interface — Zero Login / Zero Cloud / Zero Admin Blocking
  const isInsideTool = currentView.startsWith('tool_');
  const activeToolId = isInsideTool ? currentView.replace('tool_', '') : null;
  const activeTool = activeToolId
    ? ALL_CALCULATORS.find((c) => c.id === activeToolId)
    : null;

  // First-Launch Permission Screen: shown once BEFORE opening the main GAULE Calculator dashboard
  if (showFirstLaunchPermissions && !isAppLocked) {
    return (
      <>
        <FirstLaunchPermissionsModal
          isOpen={true}
          language={language}
          isReviewMode={false}
          onClose={() => {
            markFirstLaunchPermissionsCompleted();
            setShowFirstLaunchPermissions(false);
            setShowWelcomeSplash(false);
            setIsGuidedPermissionsOpen(false);
          }}
          showToast={showToast}
        />
        <FriendlyErrorBanner language={language} />
        {toastMessage && (
          <div className="fixed top-[calc(4.75rem+env(safe-area-inset-top,0px))] left-1/2 -translate-x-1/2 z-[95] neu-blue-panel text-white text-xs font-bold py-2 px-4 rounded-2xl max-w-[calc(100vw-2rem)] text-center break-words shadow-xl pointer-events-none">
            {toastMessage}
          </div>
        )}
      </>
    );
  }

  // Complete separation for Hamro Pasal
  if (currentView === 'hamro_pasal' && !appConfig.features.disableHamroPasal) {
    return (
      <>
        <Suspense fallback={<div className="min-h-[100dvh] bg-[#EAF0F8] dark:bg-[#151E2E] flex items-center justify-center text-[#18243A] dark:text-[#EFF4FB] text-sm font-semibold">Loading...</div>}>
          <PasalMainView
            key={`pasal_${accountEpoch}`}
            language={language}
            onLanguageChange={handleLanguageChange}
            onReturnToCalculator={handleBack}
          />
        </Suspense>
        {showWelcomeSplash && !showFirstLaunchPermissions && !isAppLocked && (
          <WelcomeSplash
            language={language}
            onComplete={() => setShowWelcomeSplash(false)}
          />
        )}
      </>
    );
  }

  const isFullScreenAdminCommandCenter =
    currentView === 'admin_panel' &&
    allowAdminPlatform &&
    isAuthorizedAdminUser &&
    isAdminVerified;

  return (
    <div
      className={`min-h-[100dvh] flex justify-center items-start font-sans antialiased ${
        isFullScreenAdminCommandCenter
          ? 'bg-[#040814] text-slate-100'
          : 'bg-[#DFE7F2] dark:bg-[#0F1624] text-[#18243A] dark:text-[#EFF4FB]'
      }`}
    >
      {/* Android Shell Container (Full-width Command Center for verified Admin) */}
      <div
        className={`w-full min-h-[100dvh] flex flex-col relative overflow-x-clip ${
          isFullScreenAdminCommandCenter
            ? 'max-w-none bg-[#050B18]'
            : 'max-w-lg bg-[#EAF0F8] dark:bg-[#151E2E] sm:shadow-2xl'
        }`}
      >
        {/* App Header */}
        {!isFullScreenAdminCommandCenter && (
          <Header
          currentView={currentView}
          activeToolTitle={
            activeTool
              ? getToolName(activeTool, language)
              : currentView === 'admin_panel'
              ? pick5(language, {
                  en: 'Admin Panel',
                  hi: 'एडमिन पैनल',
                  ne: 'एडमिन पैनल',
                  bho: 'एडमिन पैनल',
                  mai: 'एडमिन पैनल',
                })
              : currentView === 'recycle_bin'
              ? 'RECYCLE BIN'
              : currentView === 'data_manager_dashboard'
              ? 'DATA MANAGER'
              : currentView === 'version_history'
              ? 'VERSION HISTORY'
              : currentView === 'connected_devices'
              ? 'CONNECTED DEVICES'
              : currentView === 'storage_monitor'
              ? 'STORAGE MONITOR'
              : currentView === 'backup_restore'
              ? 'BACKUP & RESTORE'
              : currentView === 'data_migration'
              ? 'DATA MIGRATION'
              : currentView === 'notebook_dudh'
              ? language === 'en'
                ? 'Milk Hisab'
                : 'दूध हिसाब'
              : currentView === 'privacy'
              ? 'Privacy Policy'
              : currentView === 'not_found'
              ? '404 – Page Not Found'
              : currentView === 'notebook_car'
              ? pick5(language, {
                  en: 'Car Booking',
                  hi: 'कार बुकिंग',
                  ne: 'कार बुकिङ',
                  bho: 'कार बुकिंग',
                  mai: 'कार बुकिंग',
                })
              : undefined
          }
          activeToolSubtitle={
            activeTool
              ? getToolDesc(activeTool, language)
              : currentView === 'admin_panel'
              ? pick5(language, {
                  en: 'Admin Control Center',
                  hi: 'एडमिन कंट्रोल सेंटर',
                  ne: 'एडमिन कन्ट्रोल सेन्टर',
                  bho: 'एडमिन कंट्रोल सेंटर',
                  mai: 'एडमिन कंट्रोल सेंटर',
                })
              : currentView === 'recycle_bin'
              ? '30-Day Automatic Retention'
              : undefined
          }
          onBack={handleBack}
          language={language}
          onLanguageChange={handleLanguageChange}
          onOpenDrawer={() => setIsDrawerOpen(true)}
          user={user}
          onOpenApkModal={() => setIsApkModalOpen(true)}
          onOpenHamroPasal={() => navigateTo('hamro_pasal')}
          onOpenProfileModal={() => {
            if (!user || user.isGuest) {
              setIsLoginModalOpen(true);
            } else {
              setIsProfileModalOpen(true);
            }
          }}
          onOpenLoginModal={() => setIsLoginModalOpen(true)}
          unreadNotificationCount={unreadNotificationCount}
          onOpenNotifications={() => setIsNotificationsOpen(true)}
          />
        )}

        {/* Main View Area */}
        <main
          className={`flex-1 min-w-0 ${
            isFullScreenAdminCommandCenter
              ? 'p-0'
              : 'px-3 sm:px-3.5 pt-3 pb-[calc(5.75rem+env(safe-area-inset-bottom,0px))]'
          }`}
        >
          {appConfig.maintenance.maintenanceMode && !isAuthorizedAdminUser && currentView !== 'admin_panel' ? (
            <div className="min-h-[60vh] flex flex-col items-center justify-center p-4 text-center" data-no-translate="true">
              <div className="neu-card rounded-3xl p-6 max-w-sm w-full space-y-4">
                <div className="w-14 h-14 mx-auto rounded-2xl neu-inset-sm flex items-center justify-center text-amber-600 dark:text-amber-400">
                  <Wrench className="w-7 h-7" />
                </div>
                <h2 className="text-lg font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {pick5(language, {
                    en: 'Maintenance Mode',
                    hi: 'ऐप रखरखाव जारी है',
                    ne: 'मर्मत सम्भार हुँदैछ',
                    bho: 'ऐप मेंटेनेंस चल रहल बा',
                    mai: 'ऐप रखरखाव चलि रहल अछि',
                  })}
                </h2>
                <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
                  {appConfig.maintenance.maintenanceMessage ||
                    'Scheduled maintenance is underway. Please check back shortly.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      void appConfigManager.refreshFromCloud();
                    }}
                    className="neu-btn min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh</span>
                  </button>
                  {allowAdminPlatform && (
                    <button
                      type="button"
                      onClick={() => setIsLoginModalOpen(true)}
                      className="neu-btn-blue min-h-[42px] px-4 rounded-xl text-xs font-bold text-white cursor-pointer"
                    >
                      Admin Sign In
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : appConfigManager.isForceUpdateRequired() && !isAuthorizedAdminUser && currentView !== 'admin_panel' ? (
            <div className="min-h-[60vh] flex flex-col items-center justify-center p-4 text-center" data-no-translate="true">
              <div className="neu-card rounded-3xl p-6 max-w-sm w-full space-y-4">
                <div className="w-14 h-14 mx-auto rounded-2xl neu-inset-sm flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF]">
                  <Sparkles className="w-7 h-7" />
                </div>
                <h2 className="text-lg font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  {pick5(language, {
                    en: `Update Required (v${appConfig.maintenance.latestAppVersion})`,
                    hi: `नया अपडेट आवश्यक है (v${appConfig.maintenance.latestAppVersion})`,
                    ne: `नयाँ अपडेट आवश्यक छ (v${appConfig.maintenance.latestAppVersion})`,
                    bho: `नया अपडेट जरूरी बा (v${appConfig.maintenance.latestAppVersion})`,
                    mai: `नव अपडेट आवश्यक अछि (v${appConfig.maintenance.latestAppVersion})`,
                  })}
                </h2>
                <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
                  {appConfig.maintenance.updateNotes ||
                    'Please update Gaule Calculator to the latest version to continue.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="neu-btn-blue min-h-[42px] px-4 rounded-xl text-xs font-bold text-white cursor-pointer"
                  >
                    Reload / Update
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {appConfigManager.isUpdateAvailable() && currentView === 'home' && (
                <div className="mb-3 rounded-2xl neu-card-sm border border-[#2455C5]/25 p-3 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Sparkles className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                        New Update v{appConfig.maintenance.latestAppVersion}
                      </p>
                      {appConfig.maintenance.updateNotes && (
                        <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] line-clamp-1">
                          {appConfig.maintenance.updateNotes}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="neu-btn-blue px-3 py-1.5 rounded-xl text-[11px] font-bold text-white shrink-0 cursor-pointer"
                  >
                    Update
                  </button>
                </div>
              )}
              {currentView === 'home' && (
            <HomeView
              key={`home_${accountEpoch}`}
              language={language}
              currency={currency}
              user={user}
              pinnedIds={pinnedIds}
              recentIds={recentIds}
              onTogglePin={handleTogglePin}
              onSelectTool={handleSelectTool}
              onNavigate={(view) => {
                if (view === 'tools') setToolsCategoryFilter('all');
                navigateTo(view);
              }}
              onSelectCategory={(cat) => {
                setToolsCategoryFilter(cat);
                navigateTo('tools');
              }}
              onOpenProfileModal={() => setIsProfileModalOpen(true)}
            />
          )}

          <Suspense fallback={<div className="py-12 text-center text-xs font-semibold text-[#667085] dark:text-[#94A3B8]">Loading...</div>}>
            {currentView === 'tools' && (
              <ToolsView
                key={`tools_${accountEpoch}`}
                language={language}
                currency={currency}
                pinnedIds={pinnedIds}
                initialCategory={toolsCategoryFilter}
                initialSearchQuery={initialToolsSearchQuery}
                onTogglePin={handleTogglePin}
                onSelectTool={handleSelectTool}
                onOpenHamroPasal={() => navigateTo('hamro_pasal')}
              />
            )}

            {(currentView === 'notebook' ||
              currentView === 'notebook_dudh' ||
              currentView === 'notebook_car') && (
              <NotebookView
                key={`notebook_${accountEpoch}_${currentView}`}
                language={language}
                currency={currency}
                showToast={showToast}
                onNavigate={navigateTo}
                initialTab={
                  currentView === 'notebook_dudh'
                    ? 'dudh'
                    : currentView === 'notebook_car'
                    ? 'car'
                    : 'pasal'
                }
              />
            )}

            {currentView === 'history' && (
              <HistoryView
                key={`history_${accountEpoch}`}
                language={language}
                currency={currency}
                showToast={showToast}
              />
            )}

            {currentView === 'recycle_bin' && (
              <RecycleBinView
                key={`recycle_bin_${accountEpoch}`}
                language={language}
                user={user}
                showToast={showToast}
              />
            )}

            {currentView === 'data_manager_dashboard' && (
              <DataManagerDashboardView
                key={`dm_dash_${accountEpoch}`}
                language={language}
                user={user}
                onNavigate={navigateTo}
                onOpenSyncStatus={() => setIsSyncStatusOpen(true)}
                onBack={handleBack}
                showToast={showToast}
              />
            )}

            {currentView === 'version_history' && (
              <VersionHistoryView
                key={`vh_${accountEpoch}`}
                language={language}
                user={user}
                onBack={handleBack}
                showToast={showToast}
              />
            )}

            {currentView === 'connected_devices' && (
              <ConnectedDevicesView
                key={`devices_${accountEpoch}`}
                language={language}
                user={user}
                onDeviceLimitConflict={(c) => setDeviceLimitConflict(c)}
                onBack={handleBack}
                showToast={showToast}
              />
            )}

            {currentView === 'storage_monitor' && (
              <StorageMonitorView
                key={`storage_${accountEpoch}`}
                language={language}
                user={user}
                onBack={handleBack}
                showToast={showToast}
              />
            )}

            {currentView === 'backup_restore' && (
              <BackupRestoreView
                key={`backup_${accountEpoch}`}
                language={language}
                user={user}
                onOpenNewPhoneWizard={(st) => setNewPhoneRestoreState(st)}
                onBack={handleBack}
                showToast={showToast}
              />
            )}

            {currentView === 'data_migration' && (
              <DataMigrationView
                key={`migration_${accountEpoch}`}
                language={language}
                user={user}
                onBack={handleBack}
                showToast={showToast}
              />
            )}

            {currentView === 'privacy' && (
              <PrivacyPolicyView
                language={language}
                onNavigateHome={() => navigateTo('home')}
              />
            )}

            {currentView === 'not_found' && (
              <NotFoundView
                language={language}
                onNavigateHome={() => navigateTo('home')}
                onNavigateTools={() => navigateTo('tools')}
                onSelectTool={(toolId) => handleSelectTool(toolId)}
              />
            )}

            {currentView === 'settings' && (
              <SettingsView
                key={`settings_${accountEpoch}`}
                language={language}
                onLanguageChange={handleLanguageChange}
                currency={currency}
                onCurrencyChange={handleCurrencyChange}
                user={user}
                onOpenPrivacyModal={() => setIsPrivacyModalOpen(true)}
                onOpenFeedbackModal={() => {
                  setFeedbackInitialTab('submit');
                  setFeedbackInitialTicketId(null);
                  setIsFeedbackModalOpen(true);
                }}
                feedbackBadgeCount={feedbackBadgeCount}
                onOpenReminders={() => setIsRemindersOpen(true)}
                onOpenDirectAdModal={isAuthorizedAdminUser ? () => setIsDirectAdModalOpen(true) : undefined}
                onOpenProfileModal={() => setIsProfileModalOpen(true)}
                onOpenLoginModal={() => setIsLoginModalOpen(true)}
                onLogout={handleLogout}
                onOpenRecycleBin={() => navigateTo('recycle_bin')}
                onOpenSyncStatus={() => setIsSyncStatusOpen(true)}
                onOpenPermissionSetup={() => setIsGuidedPermissionsOpen(true)}
                onNavigate={navigateTo}
                onOpenAdminPanel={isAuthorizedAdminUser ? openAdminPanel : undefined}
                showToast={showToast}
              />
            )}

            {currentView === 'admin_panel' && allowAdminPlatform && (
              isAuthorizedAdminUser && isAdminVerified ? (
                <AdminPanelView
                  language={language}
                  onLanguageChange={handleLanguageChange}
                  user={user}
                  onLogout={handleLogout}
                  onSwitchAccount={() => {
                    setIsLoginModalOpen(true);
                  }}
                  onBackToApp={() => navigateTo('home')}
                  showToast={showToast}
                />
              ) : isAuthorizedAdminUser && isCheckingAdmin ? (
                <div className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center" data-no-translate="true">
                  <div className="neu-card rounded-3xl p-7 max-w-xs w-full space-y-3">
                    <div className="w-10 h-10 mx-auto rounded-full border-3 border-[#2455C5] border-t-transparent animate-spin" />
                    <h2 className="text-base font-bold text-[#18243A] dark:text-[#EFF4FB]">
                      {pick5(language, {
                        en: 'Verifying Admin Access...',
                        hi: 'एडमिन एक्सेस की जाँच हो रही है...',
                        ne: 'एडमिन पहुँच जाँच भइरहेको छ...',
                        bho: 'एडमिन एक्सेस के जाँच हो रहल बा...',
                        mai: 'एडमिन एक्सेसक जाँच भऽ रहल अछि...',
                      })}
                    </h2>
                    <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                      {pick5(language, {
                        en: `Checking verified Google account (${ADMIN_EMAIL})`,
                        hi: `Google खाता (${ADMIN_EMAIL}) सत्यापित किया जा रहा है`,
                        ne: `Google खाता (${ADMIN_EMAIL}) प्रमाणित गरिँदैछ`,
                        bho: `Google खाता (${ADMIN_EMAIL}) सत्यापित कइल जा रहल बा`,
                        mai: `Google खाता (${ADMIN_EMAIL}) सत्यापित कएल जा रहल अछि`,
                      })}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center" data-no-translate="true">
                  <div className="neu-card rounded-3xl p-7 max-w-xs w-full flex flex-col items-center space-y-3">
                    <div className="w-14 h-14 rounded-2xl neu-inset-sm flex items-center justify-center text-[#B91C1C] dark:text-[#F87171]">
                      <Lock className="w-7 h-7" />
                    </div>
                    <h2 className="text-lg font-bold text-[#18243A] dark:text-[#EFF4FB]">
                      {!user || user.isGuest
                        ? pick5(language, {
                            en: 'Admin Login Required',
                            hi: 'एडमिन लॉगिन आवश्यक है',
                            ne: 'एडमिन लगइन आवश्यक छ',
                            bho: 'एडमिन लॉगिन जरूरी बा',
                            mai: 'एडमिन लॉगिन आवश्यक अछि',
                          })
                        : isAuthorizedAdminUser
                        ? pick5(language, {
                            en: 'Admin Verification Needed',
                            hi: 'एडमिन सत्यापन आवश्यक है',
                            ne: 'एडमिन प्रमाणीकरण आवश्यक छ',
                            bho: 'एडमिन सत्यापन जरूरी बा',
                            mai: 'एडमिन सत्यापन आवश्यक अछि',
                          })
                        : pick5(language, {
                            en: 'Access Denied',
                            hi: 'प्रवेश अस्वीकृत',
                            ne: 'पहुँच अस्वीकृत',
                            bho: 'एक्सेस मना बा',
                            mai: 'प्रवेश अस्वीकृत',
                          })}
                    </h2>
                    <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
                      {!user || user.isGuest
                        ? pick5(language, {
                            en: `Please sign in with ${ADMIN_EMAIL} via Google to open the Admin Panel.`,
                            hi: `एडमिन पैनल खोलने के लिए कृपया ${ADMIN_EMAIL} Google खाते से लॉगिन करें।`,
                            ne: `एडमिन प्यानल खोल्न कृपया ${ADMIN_EMAIL} Google खाताबाट लगइन गर्नुहोस्।`,
                            bho: `एडमिन पैनल खोले खातिर कृपया ${ADMIN_EMAIL} Google खाता से लॉगिन करीं।`,
                            mai: `एडमिन पैनल खोलबाक लेल कृपया ${ADMIN_EMAIL} Google खाता सँ लॉगिन करू।`,
                          })
                        : isAuthorizedAdminUser
                        ? adminRoleManager.getLastRoleDiagnostic().message ||
                          pick5(language, {
                            en: `Please re-verify Google Sign-In with ${ADMIN_EMAIL} to open the Admin Panel.`,
                            hi: `एडमिन पैनल खोलने के लिए कृपया ${ADMIN_EMAIL} से Google Sign-In पुनः सत्यापित करें।`,
                            ne: `एडमिन प्यानल खोल्न कृपया ${ADMIN_EMAIL} बाट Google Sign-In पुनः प्रमाणित गर्नुहोस्।`,
                            bho: `एडमिन पैनल खोले खातिर कृपया ${ADMIN_EMAIL} से Google Sign-In फेर से सत्यापित करीं।`,
                            mai: `एडमिन पैनल खोलबाक लेल कृपया ${ADMIN_EMAIL} सँ Google Sign-In पुनः सत्यापित करू।`,
                          })
                        : pick5(language, {
                            en: `This Admin Panel is restricted to ${ADMIN_EMAIL} only.`,
                            hi: `यह एडमिन पैनल केवल ${ADMIN_EMAIL} के लिए है।`,
                            ne: `यो एडमिन प्यानल ${ADMIN_EMAIL} को लागि मात्र हो।`,
                            bho: `ई एडमिन पैनल सिर्फ ${ADMIN_EMAIL} खातिर बा।`,
                            mai: `ई एडमिन पैनल केवल ${ADMIN_EMAIL} कें लेल अछि।`,
                          })}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => navigateTo('home')}
                        className="neu-btn min-h-[42px] px-4 rounded-xl font-semibold text-xs cursor-pointer"
                      >
                        {pick5(language, {
                          en: 'Back to Home',
                          hi: 'होम पर जाएँ',
                          ne: 'होममा फर्कनुहोस्',
                          bho: 'होम पर जाईं',
                          mai: 'होम पर जाउ',
                        })}
                      </button>
                      {isAuthorizedAdminUser && (
                        <button
                          type="button"
                          onClick={() => void triggerAdminVerification(user)}
                          className="neu-btn min-h-[42px] px-4 rounded-xl font-semibold text-xs cursor-pointer"
                        >
                          {pick5(language, {
                            en: 'Retry Verify',
                            hi: 'पुनः जाँचें',
                            ne: 'पुनः जाँच्नुहोस्',
                            bho: 'फेर से जाँचीं',
                            mai: 'पुनः जाँचू',
                          })}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsLoginModalOpen(true)}
                        className="neu-btn-blue min-h-[42px] px-4 rounded-xl font-semibold text-xs cursor-pointer"
                      >
                        {!user || user.isGuest
                          ? pick5(language, {
                              en: 'Sign In',
                              hi: 'लॉगिन करें',
                              ne: 'लगइन गर्नुहोस्',
                              bho: 'लॉगिन करीं',
                              mai: 'लॉगिन करू',
                            })
                          : isAuthorizedAdminUser
                          ? pick5(language, {
                              en: 'Re-Verify Google',
                              hi: 'Google सत्यापित करें',
                              ne: 'Google प्रमाणित गर्नुहोस्',
                              bho: 'Google सत्यापित करीं',
                              mai: 'Google सत्यापित करू',
                            })
                          : pick5(language, {
                              en: 'Switch Account',
                              hi: 'खाता बदलें',
                              ne: 'खाता बदल्नुहोस्',
                              bho: 'खाता बदलीं',
                              mai: 'खाता बदलू',
                            })}
                      </button>
                    </div>
                  </div>
                </div>
              )
            )}

            {/* Deep Calculator Views */}
            {currentView === 'tool_doodh' && (
              <DoodhCalculator
                key={`doodh_${accountEpoch}`}
                language={language}
                currency={currency}
                onOpenNotebook={() => navigateTo('notebook_dudh')}
                showToast={showToast}
              />
            )}

            {currentView === 'tool_byaj' && (
              <ByajCalculator
                key={`byaj_${accountEpoch}`}
                language={language}
                currency={currency}
                showToast={showToast}
              />
            )}

            {currentView === 'tool_price-weight' && (
              <PriceWeightCalculator
                key={`price_weight_${accountEpoch}`}
                language={language}
                currency={currency}
                onOpenNotebook={() => navigateTo('notebook')}
                showToast={showToast}
              />
            )}

            {currentView === 'tool_gold-silver' && (
              <GoldSilverCalculator
                key={`gold_silver_${goldSilverInitialMetal}_${accountEpoch}`}
                language={language}
                currency={currency}
                initialMetal={goldSilverInitialMetal}
                onOpenNotebook={() => navigateTo('notebook')}
                showToast={showToast}
              />
            )}

            {currentView === 'tool_ram-naam-jaap' && (
              <RamNaamJaapCounter
                key={`ram_naam_jaap_${accountEpoch}`}
                mode="sitaram"
                language={language}
                showToast={showToast}
              />
            )}

            {currentView === 'tool_radhe-radhe-jaap' && (
              <RamNaamJaapCounter
                key={`radhe_radhe_jaap_${accountEpoch}`}
                mode="radhe_radhe"
                language={language}
                showToast={showToast}
              />
            )}

            {currentView === 'tool_khet-jotai' && (
              <KhetJotaiCalculator
                key={`khet_jotai_${accountEpoch}`}
                language={language}
                showToast={showToast}
              />
            )}

            {currentView === 'tool_car-booking' && (
              <CarBookingManager
                key={`car_booking_${accountEpoch}`}
                language={language}
                currency={currency}
                showToast={showToast}
                onOpenRecycleBin={() => navigateTo('recycle_bin')}
              />
            )}

            {currentView === 'tool_qr-generator' && (
              <QrGeneratorTool
                key={`qr_generator_${accountEpoch}`}
                language={language}
                showToast={showToast}
              />
            )}

            {currentView === 'tool_qr-scanner' && (
              <QrScannerTool
                key={`qr_scanner_${accountEpoch}`}
                language={language}
                showToast={showToast}
              />
            )}

            {/* Generic View for remaining tools */}
            {isInsideTool &&
              activeTool &&
              ![
                'doodh',
                'byaj',
                'price-weight',
                'gold-silver',
                'ram-naam-jaap',
                'radhe-radhe-jaap',
                'khet-jotai',
                'car-booking',
                'qr-generator',
                'qr-scanner',
              ].includes(activeTool.id) && (
                <GeneralCalculator
                  key={`general_${activeTool.id}_${accountEpoch}`}
                  tool={activeTool}
                  language={language}
                  currency={currency}
                  showToast={showToast}
                  onBack={handleBack}
                />
            )}
          </Suspense>
            </>
          )}
        </main>

        {/* Bottom Navigation */}
        {!isFullScreenAdminCommandCenter && (
          <BottomNav
            currentView={currentView}
            onNavigate={navigateTo}
            language={language}
          />
        )}

        <Suspense fallback={null}>
          {/* Side Navigation Drawer */}
          {isDrawerOpen && (
            <NavigationDrawer
              isOpen={isDrawerOpen}
              onClose={() => setIsDrawerOpen(false)}
              currentView={currentView}
              onNavigate={navigateTo}
              language={language}
              onLanguageChange={handleLanguageChange}
              currency={currency}
              onCurrencyChange={handleCurrencyChange}
              user={user}
              onOpenProfileModal={() => setIsProfileModalOpen(true)}
              onOpenLoginModal={() => setIsLoginModalOpen(true)}
              onLogout={handleLogout}
              onOpenPrivacyModal={() => setIsPrivacyModalOpen(true)}
              onOpenFeedbackModal={() => {
                setFeedbackInitialTab('submit');
                setFeedbackInitialTicketId(null);
                setIsFeedbackModalOpen(true);
              }}
              feedbackBadgeCount={feedbackBadgeCount}
              onOpenDirectAdModal={isAuthorizedAdminUser ? () => setIsDirectAdModalOpen(true) : undefined}
              onOpenAdminPanel={isAuthorizedAdminUser ? openAdminPanel : undefined}
            />
          )}

          {/* 3D Startup Animation Modal */}
          {is3DModalOpen && (
            <StartupAnimationModal
              isOpen={is3DModalOpen}
              onClose={() => setIs3DModalOpen(false)}
              language={language}
            />
          )}

          {/* Android APK & WebAPK Install & Troubleshooting Modal */}
          {isApkModalOpen && (
            <ApkInstallModal
              isOpen={isApkModalOpen}
              onClose={() => setIsApkModalOpen(false)}
              language={language}
              onDirectAccess={() => {
                if (!user) {
                  const guestUser = authManager.ensureGuestSessionOnLaunch();
                  setUser(guestUser);
                }
                setIsApkModalOpen(false);
              }}
            />
          )}

          {/* Reminders & Alerts Modal */}
          {isRemindersOpen && (
            <RemindersModal
              isOpen={isRemindersOpen}
              onClose={() => setIsRemindersOpen(false)}
              language={language}
              showToast={showToast}
            />
          )}

          {/* Profile Modal (Google Account + Offline Business Identity) */}
          {isProfileModalOpen && (
            <UserProfileModal
              isOpen={isProfileModalOpen}
              onClose={() => setIsProfileModalOpen(false)}
              user={user}
              language={language}
              showToast={showToast}
              onOpenLoginModal={() => setIsLoginModalOpen(true)}
              onLogout={handleLogout}
              onOpenAdminPanel={isAuthorizedAdminUser ? openAdminPanel : undefined}
              onOpenFeedbackModal={() => {
                setFeedbackInitialTab('submit');
                setFeedbackInitialTicketId(null);
                setIsFeedbackModalOpen(true);
              }}
              feedbackBadgeCount={feedbackBadgeCount}
            />
          )}

          {/* Google Login + Guest Mode Modal */}
          {isLoginModalOpen && (
            <LoginModal
              isOpen={isLoginModalOpen}
              canClose={true}
              onClose={() => setIsLoginModalOpen(false)}
              language={language}
              onLanguageChange={handleLanguageChange}
              onLoginSuccess={(loggedInUser) => {
                setUser(loggedInUser);
                setIsLoginModalOpen(false);
                if (!loggedInUser.isGuest) {
                  showToast(
                    loggedInUser.name
                      ? `Welcome, ${loggedInUser.name}!`
                      : 'Signed in with Google!'
                  );
                }
              }}
              onOpenPrivacyPolicy={() => {
                setIsLoginModalOpen(false);
                setIsPrivacyModalOpen(true);
              }}
              onOpenApkModal={() => {
                setIsLoginModalOpen(false);
                setIsApkModalOpen(true);
              }}
            />
          )}

          {/* Dedicated Privacy Policy Modal */}
          {isPrivacyModalOpen && (
            <PrivacyPolicyModal
              isOpen={isPrivacyModalOpen}
              onClose={() => setIsPrivacyModalOpen(false)}
              language={language}
              showToast={showToast}
            />
          )}

          {/* Unified Notifications Screen */}
          {isNotificationsOpen && (
            <UserNotificationsModal
              isOpen={isNotificationsOpen}
              onClose={() => setIsNotificationsOpen(false)}
              language={language}
              notifications={unifiedNotifications}
              onOpenNotification={handleOpenUnifiedNotification}
              onMarkAllRead={() => {
                for (const n of unifiedNotifications) {
                  if (!n.isRead && n.notificationId.startsWith('ann_')) {
                    const annId = n.relatedRecordId || n.notificationId.slice(4);
                    if (annId) void acknowledgeNoticeDelivery(annId, 'read');
                  }
                }
                void markAllUnifiedNotificationsRead(
                  unifiedNotifications.map((n) => n.notificationId),
                  user?.uid
                );
              }}
              onClearAll={() => {
                void clearAllUnifiedNotifications(
                  unifiedNotifications.map((n) => n.notificationId),
                  user?.uid
                );
                showToast('Notifications cleared.');
              }}
              onDeleteOne={(id) => {
                void deleteSingleUnifiedNotification(id, user?.uid);
              }}
            />
          )}

          {/* Help & Feedback / Support Ticket Modal */}
          {isFeedbackModalOpen && (
            <HelpFeedbackModal
              isOpen={isFeedbackModalOpen}
              onClose={() => {
                setIsFeedbackModalOpen(false);
                setFeedbackInitialTicketId(null);
              }}
              language={language}
              user={user}
              initialTab={feedbackInitialTab}
              initialTicketId={feedbackInitialTicketId}
              showToast={showToast}
            />
          )}

          {/* Direct Advertisement Contact & Request Status Modal (Admin only) */}
          {isDirectAdModalOpen && isAuthorizedAdminUser && (
            <DirectAdRequestModal
              isOpen={isDirectAdModalOpen}
              onClose={() => setIsDirectAdModalOpen(false)}
              language={language}
              user={user}
              onOpenLoginModal={() => setIsLoginModalOpen(true)}
              showToast={showToast}
            />
          )}

          {/* Sync Status Modal */}
          {isSyncStatusOpen && (
            <SyncStatusModal
              isOpen={isSyncStatusOpen}
              onClose={() => setIsSyncStatusOpen(false)}
              language={language}
              user={user}
              onOpenLoginModal={() => {
                setIsSyncStatusOpen(false);
                setIsLoginModalOpen(true);
              }}
            />
          )}

          {/* 6th-Device Limit & Explicit Revocation Modal */}
          {deviceLimitConflict && deviceLimitConflict.limitReached && (
            <DeviceLimitModal
              conflict={deviceLimitConflict}
              language={language}
              onClose={() => {
                clearPendingDeviceLimitConflict(deviceLimitConflict.ownerUid);
                setDeviceLimitConflict(null);
              }}
              onResolved={() => {
                setDeviceLimitConflict(null);
              }}
              showToast={showToast}
            />
          )}

          {/* Automatic New-Phone Restore Wizard Modal */}
          {newPhoneRestoreState && !newPhoneRestoreState.dismissed && (
            <NewPhoneRestoreModal
              restoreState={newPhoneRestoreState}
              language={language}
              onStateChange={(next) => setNewPhoneRestoreState(next)}
              showToast={showToast}
            />
          )}
        </Suspense>

        {/* Offline Status Indicator */}
        <OfflineIndicator language={language} />

        {/* Calm User-Friendly Error Notification Banner */}
        <FriendlyErrorBanner language={language} />

        {/* Cold-Launch Welcome Splash Theme -> Directly reveals Dashboard */}
        {showWelcomeSplash && !showFirstLaunchPermissions && !isAppLocked && (
          <WelcomeSplash
            language={language}
            onComplete={() => {
              setShowWelcomeSplash(false);
            }}
          />
        )}

        {/* Guided Permission Review (explicitly opened only) */}
        {isGuidedPermissionsOpen && !isAppLocked && (
          <FirstLaunchPermissionsModal
            isOpen={true}
            language={language}
            isReviewMode={true}
            onClose={() => {
              setIsGuidedPermissionsOpen(false);
            }}
            showToast={showToast}
          />
        )}

        {/* Ephemeral Snackbar Notification */}
        {toastMessage && (
          <div className="fixed top-[calc(4.75rem+env(safe-area-inset-top,0px))] left-1/2 -translate-x-1/2 z-[95] neu-blue-panel text-white text-xs font-bold py-2 px-4 rounded-2xl max-w-[calc(100vw-2rem)] text-center break-words shadow-xl pointer-events-none">
            {toastMessage}
          </div>
        )}

        {/* Optional Enterprise App Lock Screen (Biometric + Salted PIN) */}
        {isAppLocked && user && (
          <div className="fixed inset-0 z-[90] bg-[#EAF0F8] dark:bg-[#151E2E] flex items-center justify-center p-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] overflow-y-auto">
            <div className="w-full max-w-sm neu-card rounded-3xl p-5 sm:p-6 space-y-4 sm:space-y-5 text-center my-auto">
              <div className="w-16 h-16 mx-auto rounded-2xl neu-blue-panel text-white flex items-center justify-center">
                <Lock className="w-8 h-8" />
              </div>

              <div className="space-y-1">
                <h2 className="text-base font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                  GAULE CALCULATOR Locked
                </h2>
                <p className="text-xs text-[#68758A] dark:text-[#94A3B8] truncate">
                  {user.name && !/^guest/i.test(user.name) ? user.name : 'Offline Device Mode'}
                </p>
              </div>

              {appLockManager.isBiometricHardwareAvailable() && (
                <button
                  type="button"
                  disabled={isUnlockingBio}
                  onClick={async () => {
                    setLockError('');
                    setIsUnlockingBio(true);
                    const res = await appLockManager.authenticateBiometric(user.uid);
                    setIsUnlockingBio(false);
                    if (res.success) {
                      setIsAppLocked(false);
                      setLockPinInput('');
                    } else {
                      setLockError(res.error || 'Biometric unlock failed.');
                    }
                  }}
                  className="w-full min-h-[48px] py-2.5 px-4 rounded-2xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Fingerprint className="w-4.5 h-4.5" />
                  <span>{isUnlockingBio ? 'Verifying...' : 'Unlock with Fingerprint / Device Lock'}</span>
                </button>
              )}

              {ownerSecurity.isPinEnabled() && (
                <form
                  className="space-y-3"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setLockError('');
                    const res = await ownerSecurity.verifyPinAsync(lockPinInput);
                    if (res.ok) {
                      setIsAppLocked(false);
                      setLockPinInput('');
                    } else if (res.locked) {
                      setLockError(`Too many wrong attempts. Try again in ${res.remainingSeconds}s.`);
                    } else {
                      setLockError('Incorrect Security PIN.');
                    }
                  }}
                >
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={lockPinInput}
                    onChange={(e) => setLockPinInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter Security PIN"
                    className="w-full min-h-[46px] py-2 px-4 rounded-2xl neu-inset-sm text-center text-sm font-extrabold tracking-widest text-[#18243A] dark:text-[#EFF4FB] outline-none"
                  />
                  <button
                    type="submit"
                    className="w-full min-h-[44px] py-2 px-4 rounded-2xl neu-btn text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#2455C5]" />
                    <span>Unlock with PIN</span>
                  </button>
                </form>
              )}

              {!appLockManager.isBiometricHardwareAvailable() && !ownerSecurity.isPinEnabled() && (
                <button
                  type="button"
                  onClick={() => setIsAppLocked(false)}
                  className="w-full min-h-[44px] py-2 px-4 rounded-2xl neu-btn-blue text-white text-xs font-extrabold cursor-pointer"
                >
                  Continue
                </button>
              )}

              {lockError && (
                <p className="text-[11px] font-bold text-red-600 dark:text-red-400">{lockError}</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
