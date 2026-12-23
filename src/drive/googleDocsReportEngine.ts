/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * OPTIONAL GOOGLE DOCS REPORT EXPORT ENGINE
 *
 * Uses incremental `https://www.googleapis.com/auth/documents` and
 * `https://www.googleapis.com/auth/drive.file` scopes ONLY when the user explicitly
 * generates or edits a report inside the authenticated user's own Google Drive/Docs.
 *
 * Zero private records are ever sent to Firebase. Overwrite/delete actions require
 * explicit UI confirmation (`ConfirmDialog`) naming the document before invocation.
 */

import { googleDriveSyncEngine, DriveFetchFn, DriveFetchResponse } from './googleDriveSyncEngine';
import { offlineRoomDb } from '../utils/offlineRoomDb';

export type DocsReportType =
  | 'customer_statement'
  | 'khata_report'
  | 'monthly_income_expense'
  | 'milk_hisab_report'
  | 'account_summary';

export interface GeneratedGoogleDocReport {
  documentId: string;
  title: string;
  reportType: DocsReportType;
  ownerUid: string;
  createdAt: number;
  updatedAt: number;
  webViewUrl: string;
}

const DOCS_META_PREFIX = 'ghaule_docs_reports_v1_';
let customDocsFetch: DriveFetchFn | null = null;

async function callDocsApi(url: string, init?: RequestInit): Promise<DriveFetchResponse> {
  if (customDocsFetch) return customDocsFetch(url, init);
  const res = await fetch(url, init);
  return {
    ok: res.ok,
    status: res.status,
    json: () => res.json(),
    text: () => res.text(),
  };
}

function getStorageKey(uid: string): string {
  return `${DOCS_META_PREFIX}${uid}`;
}

function readLocalReportsIndex(uid: string): GeneratedGoogleDocReport[] {
  if (!uid || uid.startsWith('guest_') || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(uid));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((r) => r?.ownerUid === uid) : [];
  } catch {
    return [];
  }
}

function writeLocalReportsIndex(uid: string, list: GeneratedGoogleDocReport[]) {
  if (!uid || uid.startsWith('guest_') || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getStorageKey(uid), JSON.stringify(list.slice(0, 30)));
  } catch {}
}

function readJsonArray<T = any>(key: string): T[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export class GoogleDocsReportEngine {
  public setDocsTransportForTesting(fn: DriveFetchFn | null) {
    customDocsFetch = fn;
  }

  public getSavedReports(uid: string | null | undefined): GeneratedGoogleDocReport[] {
    if (!uid || uid.startsWith('guest_')) return [];
    return readLocalReportsIndex(uid);
  }

  public buildReportContent(
    uid: string,
    reportType: DocsReportType,
    options?: { monthLabel?: string; accountEmail?: string; accountName?: string }
  ): { title: string; bodyText: string } {
    if (!uid || uid.startsWith('guest_')) {
      throw new Error('Google Docs reports require a signed-in Google account.');
    }

    const prefix = `ghaule_u_${uid}_`;
    const customers = readJsonArray<any>(`${prefix}customers`);
    const notes = readJsonArray<any>(`${prefix}notes`);
    const history = readJsonArray<any>(`${prefix}calc_history`);
    const milkDiary = readJsonArray<any>(`${prefix}milk_diary`);
    const byaj = readJsonArray<any>(`${prefix}byaj_ledger`);
    const roomCounts = offlineRoomDb.getCounts(uid);
    const dateLabel = new Date().toISOString().slice(0, 10);

    if (reportType === 'customer_statement') {
      const totalReceivable = customers.reduce((s, c) => s + Math.max(0, Number(c.balance || 0)), 0);
      const totalPayable = customers.reduce((s, c) => s + Math.max(0, -Number(c.balance || 0)), 0);
      const lines = [
        `GAULE CALCULATOR — CUSTOMER STATEMENT`,
        `Generated: ${dateLabel} | Account: ${options?.accountEmail || uid}`,
        `Total Customers: ${customers.length}`,
        `Total To Receive (Gave): Rs. ${totalReceivable.toFixed(2)}`,
        `Total To Pay (Got): Rs. ${totalPayable.toFixed(2)}`,
        ``,
        `CUSTOMER BALANCES:`,
        ...(customers.length === 0
          ? ['No customer ledger entries recorded yet.']
          : customers.slice(0, 100).map((c, idx) => {
              const bal = Number(c.balance || 0);
              const dir = bal >= 0 ? 'Receivable' : 'Payable';
              return `${idx + 1}. ${c.name || 'Customer'} (${c.phone || 'No Phone'}) — Rs. ${Math.abs(bal).toFixed(2)} [${dir}]`;
            })),
      ];
      return {
        title: `Gaule Customer Statement (${dateLabel})`,
        bodyText: lines.join('\n'),
      };
    }

    if (reportType === 'khata_report') {
      const byajPrincipal = byaj.reduce((s, b) => s + Number(b.principal || 0), 0);
      const lines = [
        `GAULE CALCULATOR — KHATA & BYAJ REPORT`,
        `Generated: ${dateLabel} | Account: ${options?.accountEmail || uid}`,
        `Customer Ledgers: ${customers.length} | Byaj Accounts: ${byaj.length} | Notes: ${notes.length}`,
        `Total Byaj Principal Tracked: Rs. ${byajPrincipal.toFixed(2)}`,
        ``,
        `KHATA ENTRIES:`,
        ...customers.slice(0, 80).map((c, idx) => `${idx + 1}. ${c.name}: Balance Rs. ${Number(c.balance || 0).toFixed(2)} (${(c.transactions || []).length} txns)`),
        ``,
        `BYAJ LEDGER ENTRIES:`,
        ...byaj.slice(0, 80).map((b, idx) => `${idx + 1}. ${b.borrowerName}: Principal Rs. ${Number(b.principal || 0).toFixed(2)} @ ${b.monthlyRate || 0}%/mo`),
      ];
      return {
        title: `Gaule Khata Report (${dateLabel})`,
        bodyText: lines.join('\n'),
      };
    }

    if (reportType === 'monthly_income_expense') {
      const monthTag = options?.monthLabel || dateLabel.slice(0, 7);
      const monthHistory = history.filter((h) => String(h.date || '').startsWith(monthTag) || !options?.monthLabel);
      const totalAmount = monthHistory.reduce((s, h) => s + Number(h.amount || 0), 0);
      const milkRevenue = milkDiary.reduce((s, m) => s + Number(m.totalPrice || 0), 0);
      const lines = [
        `GAULE CALCULATOR — MONTHLY INCOME & EXPENSE REPORT (${monthTag})`,
        `Generated: ${dateLabel} | Account: ${options?.accountEmail || uid}`,
        `Calculations Logged: ${monthHistory.length} | Combined Volume: Rs. ${totalAmount.toFixed(2)}`,
        `Milk Hisab Value: Rs. ${milkRevenue.toFixed(2)}`,
        ``,
        `RECENT TRANSACTIONS & CALCULATIONS:`,
        ...(monthHistory.length === 0
          ? ['No calculations logged for this period.']
          : monthHistory.slice(0, 100).map((h, idx) => `${idx + 1}. [${h.date || dateLabel}] ${h.title || h.toolName}: ${h.summary || ''} (Rs. ${Number(h.amount || 0).toFixed(2)})`)),
      ];
      return {
        title: `Gaule Monthly Income & Expense (${monthTag})`,
        bodyText: lines.join('\n'),
      };
    }

    if (reportType === 'milk_hisab_report') {
      const totalLiters = milkDiary.reduce((s, m) => s + Number(m.totalLtr || 0), 0);
      const totalValue = milkDiary.reduce((s, m) => s + Number(m.totalPrice || 0), 0);
      const lines = [
        `GAULE CALCULATOR — MILK HISAB REPORT`,
        `Generated: ${dateLabel} | Account: ${options?.accountEmail || uid}`,
        `Total Diary Entries: ${milkDiary.length} | Total Volume: ${totalLiters.toFixed(2)} Ltr | Total Value: Rs. ${totalValue.toFixed(2)}`,
        ``,
        `MILK LEDGER:`,
        ...(milkDiary.length === 0
          ? ['No milk entries recorded yet.']
          : milkDiary.slice(0, 120).map((m, idx) => `${idx + 1}. ${m.bsDate || m.date}: Morning ${m.morningLtr}L + Evening ${m.eveningLtr}L = ${m.totalLtr}L @ Rs.${m.ratePerLtr}/L = Rs.${m.totalPrice}`)),
      ];
      return {
        title: `Gaule Milk Hisab Report (${dateLabel})`,
        bodyText: lines.join('\n'),
      };
    }

    // account_summary
    const lines = [
      `GAULE CALCULATOR — ACCOUNT SUMMARY REPORT`,
      `Generated: ${dateLabel}`,
      `Owner UID: ${uid}`,
      `Account: ${options?.accountName || 'User'} (${options?.accountEmail || 'Google Account'})`,
      ``,
      `LOCAL ROOM & SYNC SUMMARY:`,
      `- Total Synced/Tracked Records: ${roomCounts.total} (Synced: ${roomCounts.synced}, Pending: ${roomCounts.pending}, Failed: ${roomCounts.failed})`,
      `- Customers: ${customers.length}`,
      `- Notes: ${notes.length}`,
      `- Calculation History Items: ${history.length}`,
      `- Milk Diary Entries: ${milkDiary.length}`,
      `- Byaj Ledger Accounts: ${byaj.length}`,
    ];
    return {
      title: `Gaule Account Summary (${dateLabel})`,
      bodyText: lines.join('\n'),
    };
  }

  private async ensureAuthorizedToken(uid: string): Promise<string> {
    if (!uid || uid.startsWith('guest_')) {
      throw new Error('Google Docs export requires a signed-in Google account.');
    }
    let token = googleDriveSyncEngine.getValidInMemoryToken(uid);
    if (!token || !googleDriveSyncEngine.hasDocsScope(uid)) {
      const authRes = await googleDriveSyncEngine.authorizeUserDrive(uid, {
        forceAccountPicker: false,
        includeDocsScope: true,
        includeVisibleExportScope: true,
      });
      if (!authRes.success) {
        throw new Error(authRes.error || 'Google Docs authorization is required.');
      }
      token = googleDriveSyncEngine.getValidInMemoryToken(uid);
    }
    if (!token) {
      throw new Error('DRIVE_AUTH_REQUIRED: Authorize Google Docs access first.');
    }
    return token;
  }

  public async createDocReport(
    uid: string,
    reportType: DocsReportType,
    options?: { monthLabel?: string; accountEmail?: string; accountName?: string }
  ): Promise<GeneratedGoogleDocReport> {
    const token = await this.ensureAuthorizedToken(uid);
    const { title, bodyText } = this.buildReportContent(uid, reportType, options);

    const createRes = await callDocsApi('https://docs.googleapis.com/v1/documents', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title }),
    });

    if (!createRes.ok) {
      throw new Error(`Google Docs create failed (${createRes.status})`);
    }
    const created = await createRes.json();
    const documentId = created?.documentId;
    if (!documentId) {
      throw new Error('Google Docs did not return documentId.');
    }

    const batchRes = await callDocsApi(
      `https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: `${bodyText}\n`,
              },
            },
          ],
        }),
      }
    );

    if (!batchRes.ok) {
      throw new Error(`Google Docs content write failed (${batchRes.status})`);
    }

    const now = Date.now();
    const record: GeneratedGoogleDocReport = {
      documentId,
      title,
      reportType,
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
      webViewUrl: `https://docs.google.com/document/d/${documentId}/edit`,
    };
    const existing = readLocalReportsIndex(uid).filter((r) => r.documentId !== documentId);
    writeLocalReportsIndex(uid, [record, ...existing]);
    return record;
  }

  /**
   * Overwrites an existing Google Doc (MUST ONLY be invoked after explicit user ConfirmDialog).
   */
  public async overwriteDocReport(
    uid: string,
    documentId: string,
    reportType: DocsReportType,
    options?: { monthLabel?: string; accountEmail?: string; accountName?: string }
  ): Promise<GeneratedGoogleDocReport> {
    const token = await this.ensureAuthorizedToken(uid);
    const { title, bodyText } = this.buildReportContent(uid, reportType, options);

    // Read document endIndex first so we replace content cleanly
    const getRes = await callDocsApi(`https://docs.googleapis.com/v1/documents/${documentId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!getRes.ok) {
      throw new Error(`Unable to read Google Doc for overwrite (${getRes.status})`);
    }
    const docJson = await getRes.json();
    const bodyContent = docJson?.body?.content || [];
    const lastEnd = Number(bodyContent[bodyContent.length - 1]?.endIndex || 1);

    const requests: any[] = [];
    if (lastEnd > 2) {
      requests.push({
        deleteContentRange: {
          range: { startIndex: 1, endIndex: lastEnd - 1 },
        },
      });
    }
    requests.push({
      insertText: {
        location: { index: 1 },
        text: `${bodyText}\n`,
      },
    });

    const updateRes = await callDocsApi(
      `https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ requests }),
      }
    );
    if (!updateRes.ok) {
      throw new Error(`Google Docs overwrite failed (${updateRes.status})`);
    }

    const now = Date.now();
    const list = readLocalReportsIndex(uid);
    const prev = list.find((r) => r.documentId === documentId);
    const updated: GeneratedGoogleDocReport = {
      documentId,
      title: prev?.title || title,
      reportType,
      ownerUid: uid,
      createdAt: prev?.createdAt || now,
      updatedAt: now,
      webViewUrl: `https://docs.google.com/document/d/${documentId}/edit`,
    };
    writeLocalReportsIndex(uid, [updated, ...list.filter((r) => r.documentId !== documentId)]);
    return updated;
  }

  /**
   * Deletes an exported Google Doc report from the user's Drive (MUST ONLY run after explicit ConfirmDialog).
   */
  public async deleteDocReport(uid: string, documentId: string): Promise<void> {
    const token = await this.ensureAuthorizedToken(uid);
    const res = await callDocsApi(`https://www.googleapis.com/drive/v3/files/${documentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Failed to delete Google Doc (${res.status})`);
    }
    const list = readLocalReportsIndex(uid).filter((r) => r.documentId !== documentId);
    writeLocalReportsIndex(uid, list);
  }
}

export const googleDocsReportEngine = new GoogleDocsReportEngine();
