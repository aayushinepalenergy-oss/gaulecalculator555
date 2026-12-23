/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * OPTIONAL GOOGLE DRIVE ACTIVITY API v2 CLIENT
 *
 * Uses incremental read-only scope `https://www.googleapis.com/auth/drive.activity.readonly`
 * ONLY when requested by the user to inspect Drive backup/report file events.
 *
 * Clearly distinguished from financial audit logs (Khata / Byaj / Milk ledgers).
 */

import { googleDriveSyncEngine, DriveFetchFn, DriveFetchResponse } from './googleDriveSyncEngine';

export type NormalizedDriveAction =
  | 'create'
  | 'edit'
  | 'delete'
  | 'restore'
  | 'permission_change'
  | 'other';

export interface DriveActivityEntry {
  id: string;
  action: NormalizedDriveAction;
  actor: string;
  targetTitle: string;
  targetFileId: string | null;
  timestamp: string;
  timestampMs: number;
}

export interface DriveActivityPage {
  activities: DriveActivityEntry[];
  nextPageToken: string | null;
  disclaimer: string;
}

export const DRIVE_ACTIVITY_DISCLAIMER =
  'Google Drive Activity shows backup and exported report file events only, not Khata financial ledger audit history.';

let customActivityFetch: DriveFetchFn | null = null;

async function callActivityApi(url: string, init?: RequestInit): Promise<DriveFetchResponse> {
  if (customActivityFetch) return customActivityFetch(url, init);
  const res = await fetch(url, init);
  return {
    ok: res.ok,
    status: res.status,
    json: () => res.json(),
    text: () => res.text(),
  };
}

function classifyAction(detail: any): NormalizedDriveAction {
  if (!detail || typeof detail !== 'object') return 'other';
  if (detail.create) return 'create';
  if (detail.edit || detail.move || detail.rename) return 'edit';
  if (detail.delete) return 'delete';
  if (detail.restore) return 'restore';
  if (detail.permissionChange) return 'permission_change';
  return 'other';
}

function extractActor(actors: any[]): string {
  const first = Array.isArray(actors) ? actors[0] : null;
  if (!first) return 'You';
  if (first.user?.knownUser?.personName) return first.user.knownUser.personName;
  if (first.user?.knownUser?.isCurrentUser) return 'You';
  if (first.administrator) return 'Workspace Admin';
  if (first.system) return 'Google Drive';
  return 'Google Account User';
}

function extractTarget(targets: any[]): { title: string; fileId: string | null } {
  const first = Array.isArray(targets) ? targets[0] : null;
  const item = first?.driveItem;
  if (!item) return { title: 'Drive Backup / Document', fileId: null };
  const rawName = String(item.name || '');
  const fileId = rawName.startsWith('items/') ? rawName.replace('items/', '') : rawName || null;
  return {
    title: item.title || fileId || 'Drive File',
    fileId,
  };
}

export class GoogleDriveActivityEngine {
  public readonly disclaimer = DRIVE_ACTIVITY_DISCLAIMER;

  public setDriveActivityTransportForTesting(fn: DriveFetchFn | null) {
    customActivityFetch = fn;
  }

  public async fetchRecentDriveActivity(
    uid: string,
    options?: { pageSize?: number; pageToken?: string | null; itemName?: string }
  ): Promise<DriveActivityPage> {
    if (!uid || uid.startsWith('guest_')) {
      throw new Error('Drive Activity requires a signed-in Google account.');
    }

    let token = googleDriveSyncEngine.getValidInMemoryToken(uid);
    if (!token || !googleDriveSyncEngine.hasDriveActivityScope(uid)) {
      const authRes = await googleDriveSyncEngine.authorizeUserDrive(uid, {
        forceAccountPicker: false,
        includeDriveActivityScope: true,
      });
      if (!authRes.success) {
        throw new Error(authRes.error || 'Google Drive Activity read-only permission is required.');
      }
      token = googleDriveSyncEngine.getValidInMemoryToken(uid);
    }
    if (!token) {
      throw new Error('DRIVE_AUTH_REQUIRED: Authorize Google Drive Activity access first.');
    }

    const body: Record<string, any> = {
      pageSize: Math.min(50, Math.max(1, options?.pageSize || 20)),
    };
    if (options?.pageToken) {
      body.pageToken = options.pageToken;
    }
    if (options?.itemName) {
      body.itemName = options.itemName;
    }

    const res = await callActivityApi('https://driveactivity.googleapis.com/v2/activity:query', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        res.status === 401
          ? 'DRIVE_TOKEN_EXPIRED: Re-authorize Google Drive Activity session.'
          : 'DRIVE_AUTH_REVOKED: Google Drive Activity permission denied or revoked.'
      );
    }
    if (!res.ok) {
      throw new Error(`Google Drive Activity query failed (${res.status})`);
    }

    const json = await res.json();
    const rawList = Array.isArray(json?.activities) ? json.activities : [];

    const activities: DriveActivityEntry[] = rawList.map((act: any, idx: number) => {
      const timestamp = String(
        act.timestamp || act.timeRange?.endTime || act.timeRange?.startTime || new Date().toISOString()
      );
      const target = extractTarget(act.targets);
      const action = classifyAction(act.primaryActionDetail || act.actions?.[0]?.detail);
      const actor = extractActor(act.actors);
      const timestampMs = Date.parse(timestamp) || Date.now();
      return {
        id: `${timestampMs}_${target.fileId || idx}_${action}`,
        action,
        actor,
        targetTitle: target.title,
        targetFileId: target.fileId,
        timestamp,
        timestampMs,
      };
    });

    return {
      activities,
      nextPageToken: json?.nextPageToken || null,
      disclaimer: DRIVE_ACTIVITY_DISCLAIMER,
    };
  }
}

export const googleDriveActivityEngine = new GoogleDriveActivityEngine();
