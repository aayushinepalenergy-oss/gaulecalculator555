/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Localized Labels & Badges for User Feedback & Admin Support System
 * Supports English (en), Nepali (ne), Hindi (hi), plus Bhojpuri/Maithili fallbacks.
 */

import { FeedbackProblemCategory, FeedbackTicketStatus, Language } from '../types';
import { pick5 } from './i18nHelper';

export const FEEDBACK_CATEGORIES: FeedbackProblemCategory[] = [
  'app_not_working',
  'calculation_error',
  'login_problem',
  'google_account_problem',
  'data_sync_problem',
  'data_missing',
  'pdf_printing_problem',
  'feature_request',
  'other_problem',
];

export const FEEDBACK_STATUSES: FeedbackTicketStatus[] = [
  'submitted',
  'under_review',
  'in_progress',
  'admin_replied',
  'resolved',
  'closed',
];

export function getFeedbackCategoryLabel(category: FeedbackProblemCategory, language: Language): string {
  switch (category) {
    case 'app_not_working':
      return pick5(language, {
        en: 'App Not Working',
        hi: 'ऐप काम नहीं कर रहा है',
        ne: 'एप काम गरिरहेको छैन',
        bho: 'ऐप काम नइखे करत',
        mai: 'ऐप काज नहि कऽ रहल अछि',
      });
    case 'calculation_error':
      return pick5(language, {
        en: 'Calculation Error',
        hi: 'हिसाब / गणना में गलती',
        ne: 'हिसाब / गणनामा गल्ती',
        bho: 'हिसाब में गड़बड़ी',
        mai: 'हिसाब मे गड़बड़ी',
      });
    case 'login_problem':
      return pick5(language, {
        en: 'Login Problem',
        hi: 'लॉगिन की समस्या',
        ne: 'लगइन समस्या',
        bho: 'लॉगिन के दिक्कत',
        mai: 'लॉगिनक समस्या',
      });
    case 'google_account_problem':
      return pick5(language, {
        en: 'Google Account Problem',
        hi: 'गूगल खाता समस्या',
        ne: 'गुगल खाता समस्या',
        bho: 'गूगल खाता समस्या',
        mai: 'गूगल खाता समस्या',
      });
    case 'data_sync_problem':
      return pick5(language, {
        en: 'Data Sync Problem',
        hi: 'डेटा सिंक समस्या',
        ne: 'डेटा सिङ्क समस्या',
        bho: 'डेटा सिंक दिक्कत',
        mai: 'डेटा सिंक समस्या',
      });
    case 'data_missing':
      return pick5(language, {
        en: 'Data Missing',
        hi: 'डेटा गायब / नहीं दिख रहा',
        ne: 'डेटा हराएको / नदेखिएको',
        bho: 'डेटा गायब बा',
        mai: 'डेटा हेराएल अछि',
      });
    case 'pdf_printing_problem':
      return pick5(language, {
        en: 'PDF / Printing Problem',
        hi: 'PDF / प्रिंटिंग समस्या',
        ne: 'PDF / प्रिन्टिङ समस्या',
        bho: 'PDF / प्रिंटिंग दिक्कत',
        mai: 'PDF / प्रिन्टिङ समस्या',
      });
    case 'feature_request':
      return pick5(language, {
        en: 'Feature Request',
        hi: 'नई सुविधा का सुझाव',
        ne: 'नयाँ सुविधा अनुरोध',
        bho: 'नया सुविधा के सुझाव',
        mai: 'नव सुविधाक अनुरोध',
      });
    case 'other_problem':
    default:
      return pick5(language, {
        en: 'Other Problem',
        hi: 'अन्य समस्या',
        ne: 'अन्य समस्या',
        bho: 'दोसर समस्या',
        mai: 'आन समस्या',
      });
  }
}

export function getFeedbackStatusLabel(status: FeedbackTicketStatus, language: Language): string {
  switch (status) {
    case 'submitted':
      return pick5(language, {
        en: 'Submitted',
        hi: 'भेजा गया',
        ne: 'पठाइयो',
        bho: 'भेजल गइल',
        mai: 'पठाओल गेल',
      });
    case 'under_review':
      return pick5(language, {
        en: 'Under Review',
        hi: 'समीक्षा में',
        ne: 'समीक्षामा',
        bho: 'जाँच में',
        mai: 'समीक्षा मे',
      });
    case 'in_progress':
      return pick5(language, {
        en: 'In Progress',
        hi: 'काम जारी है',
        ne: 'काम भइरहेको छ',
        bho: 'काम चल रहल बा',
        mai: 'काज चलि रहल अछि',
      });
    case 'admin_replied':
      return pick5(language, {
        en: 'Admin Replied',
        hi: 'एडमिन ने उत्तर दिया',
        ne: 'एडमिनले जवाफ दिनुभयो',
        bho: 'एडमिन जवाब देहलन',
        mai: 'एडमिन उत्तर देलनि',
      });
    case 'resolved':
      return pick5(language, {
        en: 'Resolved',
        hi: 'समाधान हो गया',
        ne: 'समाधान भयो',
        bho: 'समाधान हो गइल',
        mai: 'समाधान भऽ गेल',
      });
    case 'closed':
    default:
      return pick5(language, {
        en: 'Closed',
        hi: 'बंद किया गया',
        ne: 'बन्द गरियो',
        bho: 'बंद कइल गइल',
        mai: 'बन्द कएल गेल',
      });
  }
}

export function getFeedbackStatusBadgeClass(status: FeedbackTicketStatus): string {
  switch (status) {
    case 'submitted':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/70';
    case 'under_review':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70';
    case 'in_progress':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/70';
    case 'admin_replied':
      return 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/70';
    case 'resolved':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70';
    case 'closed':
    default:
      return 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800/70 dark:text-slate-300 dark:border-slate-700';
  }
}

export function formatFeedbackDateTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return '-';
  try {
    return new Date(ts).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  }
}
