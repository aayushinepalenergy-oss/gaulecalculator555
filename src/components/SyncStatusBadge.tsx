import React, { useEffect, useState } from 'react';
import { Cloud, CloudOff, RefreshCw, AlertCircle } from 'lucide-react';
import { Language, SyncStatusSummary, UserProfile } from '../types';
import { syncEngine } from '../firebase/syncEngine';
import { connectionMonitor } from '../firebase/connectionMonitor';
import { playTapSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';
import { getUserSyncPresentation } from '../utils/syncStatusLabels';

interface SyncStatusBadgeProps {
  language: Language;
  user?: UserProfile | null;
  onClick?: () => void;
}

export const SyncStatusBadge: React.FC<SyncStatusBadgeProps> = ({ language, user, onClick }) => {
  const uid = user && !user.isGuest ? user.uid : '';
  const [summary, setSummary] = useState<SyncStatusSummary>(() =>
    syncEngine.getStatusSummary(uid || null)
  );
  const [monitorOnline, setMonitorOnline] = useState<boolean>(() =>
    connectionMonitor.getState().isOnline
  );

  useEffect(() => {
    setSummary(syncEngine.getStatusSummary(uid || null));
    const unsubSync = syncEngine.subscribeSummary((next) => setSummary(next));
    const unsubConn = connectionMonitor.subscribe((health) => setMonitorOnline(health.isOnline));
    return () => {
      unsubSync();
      unsubConn();
    };
  }, [uid]);

  const isOnlineNow = uid ? summary.isOnline : monitorOnline;
  const effectiveSummary: SyncStatusSummary = uid
    ? summary
    : { ...summary, isOnline: isOnlineNow };
  const presentation = getUserSyncPresentation(effectiveSummary, language);

  const onlineLabel = pick5(language, {
    en: 'Online',
    hi: 'ऑनलाइन',
    bho: 'ऑनलाइन',
    mai: 'ऑनलाइन',
    ne: 'अनलाइन',
  });

  const offlineLabel = pick5(language, {
    en: 'Offline',
    hi: 'ऑफलाइन',
    bho: 'ऑफलाइन',
    mai: 'ऑफलाइन',
    ne: 'अफलाइन',
  });

  const compactLabel = !isOnlineNow
    ? offlineLabel
    : presentation.state === 'syncing'
      ? pick5(language, {
          en: 'Syncing',
          hi: 'सिंक...',
          bho: 'सिंक...',
          mai: 'सिंक...',
          ne: 'सिङ्क...',
        })
      : presentation.state === 'failed'
        ? pick5(language, {
            en: 'Sync',
            hi: 'सिंक',
            bho: 'सिंक',
            mai: 'सिंक',
            ne: 'सिङ्क',
          })
        : onlineLabel;

  const label = !isOnlineNow
    ? offlineLabel
    : presentation.state === 'synced'
      ? presentation.badgeLabel
      : compactLabel;

  const monitorTitle = pick5(language, {
    en: 'Sync Health Monitor',
    hi: 'सिंक हेल्थ मॉनिटर',
    bho: 'सिंक हेल्थ मॉनिटर',
    mai: 'सिंक हेल्थ मॉनिटर',
    ne: 'सिङ्क हेल्थ मनिटर',
  });

  const fullTitle = `${monitorTitle} • ${!isOnlineNow ? offlineLabel : presentation.statusMessage}`;

  const networkStateAttr = !isOnlineNow
    ? 'offline'
    : presentation.state === 'syncing'
      ? 'syncing'
      : presentation.state === 'failed'
        ? 'failed'
        : 'online';

  const pillColorClass = !isOnlineNow
    ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-300/40'
    : presentation.state === 'failed'
      ? 'bg-rose-500/25 hover:bg-rose-500/35 border-rose-300/45'
      : 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-300/40';

  const renderIcon = () => {
    if (!isOnlineNow) {
      return <CloudOff className="w-3.5 h-3.5 shrink-0 text-amber-200" />;
    }
    if (presentation.state === 'syncing') {
      return <RefreshCw className="w-3.5 h-3.5 shrink-0 text-[#DCE7FF] animate-spin" />;
    }
    if (presentation.state === 'failed') {
      return <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-200" />;
    }
    return <Cloud className="w-3.5 h-3.5 shrink-0 text-emerald-300" />;
  };

  if (!onClick) {
    return (
      <div
        data-testid="network-status-badge"
        data-network-state={networkStateAttr}
        className={`h-8 sm:h-9 px-2 sm:px-2.5 flex items-center gap-1 sm:gap-1.5 rounded-xl border text-white text-[10px] sm:text-[11px] font-extrabold shrink-0 max-w-[132px] ${pillColorClass}`}
        aria-label={fullTitle}
        title={fullTitle}
      >
        {renderIcon()}
        <span className="sm:hidden truncate">{compactLabel}</span>
        <span className="hidden sm:inline truncate">{label}</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        playTapSound();
        onClick();
      }}
      data-testid="network-status-badge"
      data-network-state={networkStateAttr}
      className={`h-8 sm:h-9 px-2 sm:px-2.5 flex items-center gap-1 sm:gap-1.5 rounded-xl border text-white text-[10px] sm:text-[11px] font-extrabold shrink-0 max-w-[132px] active:scale-95 transition-all cursor-pointer ${pillColorClass}`}
      aria-label={fullTitle}
      title={fullTitle}
    >
      {renderIcon()}
      <span className="sm:hidden truncate">{compactLabel}</span>
      <span className="hidden sm:inline truncate">{label}</span>
    </button>
  );
};
