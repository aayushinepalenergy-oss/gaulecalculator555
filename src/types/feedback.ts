/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — User Feedback & Admin Support Ticket Types
 */

export type FeedbackProblemCategory =
  | 'app_not_working'
  | 'calculation_error'
  | 'login_problem'
  | 'google_account_problem'
  | 'data_sync_problem'
  | 'data_missing'
  | 'pdf_printing_problem'
  | 'feature_request'
  | 'other_problem';

export type FeedbackTicketStatus =
  | 'submitted'
  | 'under_review'
  | 'in_progress'
  | 'admin_replied'
  | 'resolved'
  | 'closed';

export type FeedbackSyncState = 'synced' | 'queued_offline' | 'syncing' | 'failed';

export interface FeedbackConversationMessage {
  id: string;
  senderRole: 'user' | 'admin';
  senderName: string;
  message: string;
  createdAt: number;
}

export interface FeedbackTicket {
  id: string;
  ticketId: string;
  ownerUid: string;
  guestSessionId: string;
  isGuest: boolean;
  userEmail: string;
  userName: string;
  category: FeedbackProblemCategory;
  title: string;
  description: string;
  attachmentUrls: string[];
  attachmentStoragePaths: string[];
  status: FeedbackTicketStatus;
  adminReply: string;
  adminRepliedAt: number;
  adminRepliedBy: string;
  appVersion: string;
  deviceInfo: string;
  createdAt: number;
  updatedAt: number;
  unreadByUser: boolean;
  conversationHistory: FeedbackConversationMessage[];
}

export interface QueuedOfflineFeedbackItem {
  localId: string;
  ticketId: string;
  ownerUidHint: string;
  guestSessionId: string;
  isGuest: boolean;
  userEmail: string;
  userName: string;
  category: FeedbackProblemCategory;
  title: string;
  description: string;
  /** Temporary compressed screenshot DataURL stored locally ONLY until uploaded to Firebase Storage */
  pendingAttachmentDataUrl?: string;
  pendingAttachmentMimeType?: string;
  pendingAttachmentFileName?: string;
  appVersion: string;
  deviceInfo: string;
  createdAt: number;
  syncState: 'queued_offline' | 'syncing' | 'failed';
  lastError?: string;
  retryCount: number;
}

export interface QueuedOfflineFollowUpItem {
  localId: string;
  ticketId: string;
  ownerUidHint: string;
  messageId: string;
  senderName: string;
  message: string;
  createdAt: number;
  syncState: 'queued_offline' | 'syncing' | 'failed';
  lastError?: string;
}

export interface FeedbackSubmitInput {
  category: FeedbackProblemCategory;
  title: string;
  description: string;
  attachmentFile?: File | null;
}

export interface FeedbackAdminSummaryCounts {
  total: number;
  newProblems: number;
  inProgress: number;
  replied: number;
  resolved: number;
  closed: number;
}

export interface FeedbackSubmitResult {
  ok: boolean;
  queuedOffline: boolean;
  ticket?: FeedbackTicket;
  queuedItem?: QueuedOfflineFeedbackItem;
  error?: string;
}
