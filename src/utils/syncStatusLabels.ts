import type { Language, SyncStatusSummary } from '../types';
import { pick5 } from './i18nHelper';

export type UserSyncState =
  | 'offline_pending'
  | 'offline_saved'
  | 'syncing'
  | 'failed'
  | 'pending_online'
  | 'synced'
  | 'saved_safely';

export interface UserSyncPresentation {
  state: UserSyncState;
  badgeLabel: string;
  statusMessage: string;
  detailMessage: string;
  backupStatusLabel: string;
  pendingTotal: number;
  isSyncedConfirmed: boolean;
}

/**
 * Pure presentation mapper from real SyncStatusSummary telemetry to calm,
 * user-friendly Google Account sync copy.
 *
 * Guarantees:
 * - Never claims data is synced unless server sync actually completed (synced > 0, pending === 0, failed === 0, online).
 * - Uses exact professional Hindi sync messages for all core sync states.
 * - Contains zero technical jargon (no Firebase, Firestore, Room DB, UID, Backend, Database, API, WorkManager).
 */
export function getUserSyncPresentation(
  summary: SyncStatusSummary,
  language: Language
): UserSyncPresentation {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'SyncStatus');

  const pending = Math.max(0, summary.pending || 0);
  const failed = Math.max(0, summary.failed || 0);
  const syncing = Math.max(0, summary.syncing || 0);
  const synced = Math.max(0, summary.synced || 0);
  const pendingTotal = pending + failed;
  const isOffline = !summary.isOnline;
  const isSyncing = !isOffline && (syncing > 0 || summary.status === 'syncing');

  const backupStatusLabel =
    summary.backupStatus === 'Backup Required' || pendingTotal > 0
      ? p(
          'Backup Recommended',
          'बैकअप आवश्यक है',
          'बैकअप जरूरी बा',
          'बैकअप आवश्यक अछि',
          'ब्याकअप आवश्यक छ'
        )
      : p(
          'Google Account Backup Ready',
          'Google Account बैकअप तैयार',
          'Google Account बैकअप तैयार बा',
          'Google Account बैकअप तैयार अछि',
          'Google Account ब्याकअप तयार छ'
        );

  if (isOffline) {
    if (pendingTotal > 0) {
      return {
        state: 'offline_pending',
        badgeLabel: p(
          `Offline (${pendingTotal})`,
          `ऑफलाइन (${pendingTotal})`,
          `ऑफलाइन (${pendingTotal})`,
          `ऑफलाइन (${pendingTotal})`,
          `अफलाइन (${pendingTotal})`
        ),
        statusMessage: p(
          'No internet connection',
          'इंटरनेट उपलब्ध नहीं है',
          'इंटरनेट उपलब्ध नइखे',
          'इंटरनेट उपलब्ध नहि अछि',
          'इन्टरनेट उपलब्ध छैन'
        ),
        detailMessage: p(
          'Will sync automatically when internet is available',
          'इंटरनेट आने पर अपने आप सिंक होगा',
          'इंटरनेट अइला पर अपने आप सिंक होई',
          'इंटरनेट एला पर अपने आप सिंक होयत',
          'इन्टरनेट आएपछि स्वतः सिङ्क हुनेछ'
        ),
        backupStatusLabel,
        pendingTotal,
        isSyncedConfirmed: false,
      };
    }

    return {
      state: 'offline_saved',
      badgeLabel: p('No Internet', 'ऑफलाइन', 'ऑफलाइन', 'ऑफलाइन', 'अफलाइन'),
      statusMessage: p(
        'No internet connection',
        'इंटरनेट उपलब्ध नहीं है',
        'इंटरनेट उपलब्ध नइखे',
        'इंटरनेट उपलब्ध नहि अछि',
        'इन्टरनेट उपलब्ध छैन'
      ),
      detailMessage: p(
        'Saved safely on this device. Will sync automatically when internet is available.',
        'सुरक्षित रूप से सेव हो गया — इंटरनेट आने पर अपने आप सिंक होगा',
        'सुरक्षित रूप से सेव हो गइल — इंटरनेट अइला पर अपने आप सिंक होई',
        'सुरक्षित रूप सँ सेव भऽ गेल — इंटरनेट एला पर अपने आप सिंक होयत',
        'सुरक्षित रूपमा सेभ भयो — इन्टरनेट आएपछि स्वतः सिङ्क हुनेछ'
      ),
      backupStatusLabel,
      pendingTotal: 0,
      isSyncedConfirmed: false,
    };
  }

  if (isSyncing) {
    return {
      state: 'syncing',
      badgeLabel: p('Syncing...', 'सिंक हो रहा है', 'सिंक हो रहल बा', 'सिंक भऽ रहल अछि', 'सिङ्क हुँदैछ'),
      statusMessage: p(
        'Syncing with your Google Account',
        'Google Account में सिंक हो रहा है',
        'Google Account में सिंक हो रहल बा',
        'Google Account मे सिंक भऽ रहल अछि',
        'Google Account मा सिङ्क हुँदैछ'
      ),
      detailMessage: p(
        'Your data automatically synchronizes with your Google Account.',
        'आपका डेटा अपने आप आपके Google Account में सुरक्षित हो रहा है।',
        'राउर डेटा अपने आप राउर Google Account में सुरक्षित हो रहल बा।',
        'अहाँक डेटा अपने आप अहाँक Google Account मे सुरक्षित भऽ रहल अछि।',
        'तपाईंको डेटा स्वतः तपाईंको Google Account मा सुरक्षित हुँदैछ।'
      ),
      backupStatusLabel,
      pendingTotal,
      isSyncedConfirmed: false,
    };
  }

  if (failed > 0) {
    return {
      state: 'failed',
      badgeLabel: p(
        `Retrying (${failed})`,
        `पुनः प्रयास (${failed})`,
        `फेर कोशिश (${failed})`,
        `पुनः प्रयास (${failed})`,
        `पुनः प्रयास (${failed})`
      ),
      statusMessage: p(
        'Sync did not complete, retrying automatically',
        'सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है',
        'सिंक पूरा नइखे भइल, दोबारा कोशिश जारी बा',
        'सिंक पूरा नहि भेल, दोबारा प्रयास जारी अछि',
        'सिङ्क पूरा भएन, पुनः प्रयास जारी छ'
      ),
      detailMessage: p(
        'Your records are saved safely and will sync with your Google Account automatically.',
        'सुरक्षित रूप से सेव हो गया — इंटरनेट स्थिर होते ही अपने आप सिंक होगा।',
        'सुरक्षित रूप से सेव हो गइल — इंटरनेट ठीक होते अपने आप सिंक होई।',
        'सुरक्षित रूप सँ सेव भऽ गेल — इंटरनेट ठीक होइते अपने आप सिंक होयत।',
        'सुरक्षित रूपमा सेभ भयो — इन्टरनेट स्थिर हुनासाथ स्वतः सिङ्क हुनेछ।'
      ),
      backupStatusLabel,
      pendingTotal,
      isSyncedConfirmed: false,
    };
  }

  if (pending > 0) {
    return {
      state: 'pending_online',
      badgeLabel: p(
        `Syncing (${pending})`,
        `सिंक बाकी (${pending})`,
        `सिंक बाकी (${pending})`,
        `सिंक बाकी (${pending})`,
        `सिङ्क बाँकी (${pending})`
      ),
      statusMessage: p(
        'Saved safely',
        'सुरक्षित रूप से सेव हो गया',
        'सुरक्षित रूप से सेव हो गइल',
        'सुरक्षित रूप सँ सेव भऽ गेल',
        'सुरक्षित रूपमा सेभ भयो'
      ),
      detailMessage: p(
        'Syncing with your Google Account shortly.',
        'Google Account में सिंक हो रहा है',
        'Google Account में सिंक हो रहल बा',
        'Google Account मे सिंक भऽ रहल अछि',
        'Google Account मा सिङ्क हुँदैछ'
      ),
      backupStatusLabel,
      pendingTotal,
      isSyncedConfirmed: false,
    };
  }

  if (synced > 0) {
    return {
      state: 'synced',
      badgeLabel: p('Synced', 'सिंक हो गया', 'सिंक हो गइल', 'सिंक भऽ गेल', 'सिङ्क भयो'),
      statusMessage: p(
        'Your data is synced with your Google Account',
        'आपका डेटा सिंक हो गया है',
        'राउर डेटा सिंक हो गइल बा',
        'अहाँक डेटा सिंक भऽ गेल अछि',
        'तपाईंको डेटा सिङ्क भएको छ'
      ),
      detailMessage: p(
        'Your data is securely saved with your Google Account.',
        'आपका डेटा आपके Google Account में सुरक्षित रूप से सेव है।',
        'राउर डेटा राउर Google Account में सुरक्षित रूप से सेव बा।',
        'अहाँक डेटा अहाँक Google Account मे सुरक्षित रूप सँ सेव अछि।',
        'तपाईंको डेटा तपाईंको Google Account मा सुरक्षित रूपमा सेभ छ।'
      ),
      backupStatusLabel,
      pendingTotal: 0,
      isSyncedConfirmed: true,
    };
  }

  // Online with 0 synced records yet — never falsely claim "Synced"!
  return {
    state: 'saved_safely',
    badgeLabel: p('Saved', 'सुरक्षित', 'सुरक्षित', 'सुरक्षित', 'सुरक्षित'),
    statusMessage: p(
      'Saved safely',
      'सुरक्षित रूप से सेव हो गया',
      'सुरक्षित रूप से सेव हो गइल',
      'सुरक्षित रूप सँ सेव भऽ गेल',
      'सुरक्षित रूपमा सेभ भयो'
    ),
    detailMessage: p(
      'Your data automatically synchronizes with your Google Account.',
      'आपका डेटा अपने आप आपके Google Account से सिंक होता है।',
      'राउर डेटा अपने आप राउर Google Account से सिंक होला।',
      'अहाँक डेटा अपने आप अहाँक Google Account सँ सिंक होइत अछि।',
      'तपाईंको डेटा स्वतः तपाईंको Google Account सँग सिङ्क हुन्छ।'
    ),
    backupStatusLabel,
    pendingTotal: 0,
    isSyncedConfirmed: false,
  };
}
