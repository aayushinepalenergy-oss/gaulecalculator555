/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE DOCUMENT SCANNER — 100% LOCAL PHONE STORAGE ENGINE
 *
 * Strict Storage & Privacy Policy:
 * - ZERO Firebase, Firestore, Firebase Storage, or Cloud SyncEngine usage.
 * - On Android APK: writes directly to `Documents/GAULE Scanner/<userScope>/` via
 *   native chunked file streaming (with SAF Document Picker fallback).
 * - On Web / PWA: writes binary Blobs directly to an isolated local IndexedDB
 *   (`gaule_local_doc_scanner_v1`) so 50 MB+ files persist offline without
 *   inflating localStorage or touching cloud sync.
 * - Strict per-user account isolation: User A's scans are never visible to User B.
 */

import { authManager } from './authManager';
import { downloadBlobFile, shareBlobNative } from './androidBridge';

export type DocumentCategory =
  | 'Citizenship'
  | 'License'
  | 'Passport'
  | 'Certificate'
  | 'Receipt'
  | 'Bill'
  | 'Other';

export type DocumentExportFormat = 'pdf' | 'jpg' | 'png';

export type DocumentSortMode = 'newest' | 'oldest' | 'name_asc' | 'size_desc';

export interface ScannedDocumentRecord {
  id: string;
  ownerScope: string;
  name: string;
  fileName: string;
  category: DocumentCategory;
  format: DocumentExportFormat;
  mimeType: string;
  pageCount: number;
  sizeBytes: number;
  width: number;
  height: number;
  storageLocation: string;
  contentUri?: string;
  localFilePath?: string;
  thumbnailDataUrl?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ScannerStorageStats {
  count: number;
  totalBytes: number;
  storageLocation: string;
}

export const DOCUMENT_CATEGORIES: DocumentCategory[] = [
  'Citizenship',
  'License',
  'Passport',
  'Certificate',
  'Receipt',
  'Bill',
  'Other',
];

const IDB_NAME = 'gaule_local_doc_scanner_v1';
const IDB_VERSION = 1;
const STORE_DOCS = 'scanned_documents';

export function getScannerOwnerScope(): string {
  const user = authManager.getCurrentUser();
  if (!user) return 'guest_default';
  if (user.isGuest) return `guest_${user.guestSessionId || 'session'}`;
  return `uid_${user.uid}`;
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function sanitizeDocumentFileName(rawName: string, format: DocumentExportFormat): {
  cleanDisplayName: string;
  fileName: string;
  mimeType: string;
} {
  const cleanDisplayName = rawName.trim().slice(0, 80) || `GAULE_Scan_${Date.now()}`;
  const safeBase =
    cleanDisplayName
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || `GAULE_Scan_${Date.now()}`;
  const ext = format === 'jpg' ? 'jpg' : format === 'png' ? 'png' : 'pdf';
  const mimeType =
    format === 'jpg' ? 'image/jpeg' : format === 'png' ? 'image/png' : 'application/pdf';
  return {
    cleanDisplayName,
    fileName: `${safeBase}.${ext}`,
    mimeType,
  };
}

function hasAndroidScannerBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.AndroidDocScanner?.isAvailable && window.AndroidDocScanner.isAvailable())
  );
}

// ---------------------------------------------------------------------------
// IndexedDB Local Blob Store (Web / PWA / Fallback)
// ---------------------------------------------------------------------------
interface StoredIdbEntry {
  id: string;
  ownerScope: string;
  meta: ScannedDocumentRecord;
  blob: Blob;
}

// In-memory fallback for non-IndexedDB test runtimes
const memoryFallbackStore = new Map<string, StoredIdbEntry>();

function openScannerIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_DOCS)) {
          const store = db.createObjectStore(STORE_DOCS, { keyPath: 'id' });
          store.createIndex('ownerScope', 'ownerScope', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutEntry(entry: StoredIdbEntry): Promise<void> {
  const db = await openScannerIdb();
  if (!db) {
    memoryFallbackStore.set(entry.id, entry);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_DOCS, 'readwrite');
    tx.objectStore(STORE_DOCS).put(entry);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(new Error('Unable to save document locally'));
    };
  });
}

async function idbListByScope(scope: string): Promise<StoredIdbEntry[]> {
  const db = await openScannerIdb();
  if (!db) {
    return Array.from(memoryFallbackStore.values()).filter((e) => e.ownerScope === scope);
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DOCS, 'readonly');
      const idx = tx.objectStore(STORE_DOCS).index('ownerScope');
      const req = idx.getAll(scope);
      req.onsuccess = () => {
        db.close();
        resolve(Array.isArray(req.result) ? req.result : []);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

async function idbGetById(id: string): Promise<StoredIdbEntry | null> {
  const db = await openScannerIdb();
  if (!db) {
    return memoryFallbackStore.get(id) || null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DOCS, 'readonly');
      const req = tx.objectStore(STORE_DOCS).get(id);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredIdbEntry) || null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbDeleteById(id: string): Promise<void> {
  const db = await openScannerIdb();
  if (!db) {
    memoryFallbackStore.delete(id);
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_DOCS, 'readwrite');
      tx.objectStore(STORE_DOCS).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

// ---------------------------------------------------------------------------
// Chunked Base64 Helpers for Large Android Bridge Streams (50 MB+ safe)
// ---------------------------------------------------------------------------
function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function streamBlobToAndroidBridge(params: {
  scope: string;
  docId: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  meta: Record<string, any>;
}): Promise<{
  success: boolean;
  needsSafPicker?: boolean;
  record?: ScannedDocumentRecord;
  error?: string;
}> {
  const bridge = window.AndroidDocScanner!;
  const beginRaw = bridge.beginFileWrite?.(
    params.scope,
    params.docId,
    params.fileName,
    params.mimeType
  );
  const beginParsed = JSON.parse(beginRaw || '{}');
  if (!beginParsed.success || !beginParsed.token) {
    return { success: false, error: beginParsed.error || 'Could not start device storage write' };
  }
  const token = String(beginParsed.token);

  // 256 KB chunks -> safe across Android Binder JNI limits even for 50MB+ PDFs
  const CHUNK_BYTES = 256 * 1024;
  let offset = 0;
  while (offset < params.blob.size) {
    const slice = params.blob.slice(offset, offset + CHUNK_BYTES);
    const buf = await slice.arrayBuffer();
    const b64 = uint8ToBase64(new Uint8Array(buf));
    const ok = bridge.appendFileChunk?.(token, b64);
    if (!ok) {
      bridge.abortFileWrite?.(token);
      return { success: false, error: 'Failed writing document chunk to device storage' };
    }
    offset += CHUNK_BYTES;
  }

  const commitRaw = bridge.commitFileWrite?.(token, JSON.stringify(params.meta));
  return JSON.parse(commitRaw || '{}');
}

// ---------------------------------------------------------------------------
// Public API (Android Phone Storage + Web Local IndexedDB)
// ---------------------------------------------------------------------------

export async function saveScannedDocument(params: {
  name: string;
  category: DocumentCategory;
  format: DocumentExportFormat;
  blob: Blob;
  pageCount: number;
  width: number;
  height: number;
  thumbnailDataUrl?: string;
  ownerScope?: string;
}): Promise<{
  success: boolean;
  record?: ScannedDocumentRecord;
  pendingSafPicker?: boolean;
  error?: string;
}> {
  const scope = params.ownerScope || getScannerOwnerScope();
  const { cleanDisplayName, fileName, mimeType } = sanitizeDocumentFileName(
    params.name,
    params.format
  );
  const now = Date.now();
  const docId = `scan_${now}_${Math.random().toString(36).slice(2, 7)}`;

  const baseMeta: ScannedDocumentRecord = {
    id: docId,
    ownerScope: scope,
    name: cleanDisplayName,
    fileName,
    category: params.category,
    format: params.format,
    mimeType,
    pageCount: Math.max(1, params.pageCount),
    sizeBytes: params.blob.size,
    width: params.width,
    height: params.height,
    storageLocation: hasAndroidScannerBridge()
      ? `Documents/GAULE Scanner/${scope}/${fileName}`
      : `Device Storage (${fileName})`,
    thumbnailDataUrl: params.thumbnailDataUrl || '',
    createdAt: now,
    updatedAt: now,
  };

  if (hasAndroidScannerBridge()) {
    const result = await streamBlobToAndroidBridge({
      scope,
      docId,
      fileName,
      mimeType,
      blob: params.blob,
      meta: baseMeta,
    });
    if (result.success && result.record) {
      return { success: true, record: result.record };
    }
    if (result.needsSafPicker) {
      return { success: false, pendingSafPicker: true };
    }
    return { success: false, error: result.error || 'Unable to save to phone storage' };
  }

  // Web / PWA: store binary Blob strictly in local IndexedDB (0 Firebase sync)
  await idbPutEntry({
    id: docId,
    ownerScope: scope,
    meta: baseMeta,
    blob: params.blob,
  });

  return { success: true, record: baseMeta };
}

export async function listScannedDocuments(ownerScope?: string): Promise<ScannedDocumentRecord[]> {
  const scope = ownerScope || getScannerOwnerScope();

  if (hasAndroidScannerBridge()) {
    try {
      const raw = window.AndroidDocScanner!.listDocumentsJson?.(scope) || '[]';
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  const entries = await idbListByScope(scope);
  return entries
    .map((e) => e.meta)
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
}

export async function getScannerStorageStats(ownerScope?: string): Promise<ScannerStorageStats> {
  const scope = ownerScope || getScannerOwnerScope();

  if (hasAndroidScannerBridge()) {
    try {
      const raw = window.AndroidDocScanner!.getStorageStatsJson?.(scope) || '{}';
      const parsed = JSON.parse(raw);
      return {
        count: Number(parsed.count) || 0,
        totalBytes: Number(parsed.totalBytes) || 0,
        storageLocation: String(parsed.storageLocation || 'Documents/GAULE Scanner/'),
      };
    } catch {
      return { count: 0, totalBytes: 0, storageLocation: 'Documents/GAULE Scanner/' };
    }
  }

  const docs = await listScannedDocuments(scope);
  const totalBytes = docs.reduce((acc, d) => acc + (Number(d.sizeBytes) || 0), 0);
  return {
    count: docs.length,
    totalBytes,
    storageLocation: 'Device Local Storage (Offline)',
  };
}

export async function getScannedDocumentBlob(
  docId: string,
  ownerScope?: string
): Promise<{ blob: Blob; meta: ScannedDocumentRecord } | null> {
  const scope = ownerScope || getScannerOwnerScope();

  if (hasAndroidScannerBridge()) {
    const docs = await listScannedDocuments(scope);
    const meta = docs.find((d) => d.id === docId);
    if (!meta) return null;

    const parts: Uint8Array[] = [];
    let offset = 0;
    const CHUNK = 256 * 1024;
    while (true) {
      const raw = window.AndroidDocScanner!.readDocumentBase64Chunk?.(scope, docId, offset, CHUNK);
      const parsed = JSON.parse(raw || '{}');
      if (!parsed.success) break;
      if (parsed.base64) {
        parts.push(base64ToUint8(parsed.base64));
      }
      offset += Number(parsed.bytesRead) || 0;
      if (parsed.eof || !parsed.bytesRead) break;
    }

    const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
    const merged = new Uint8Array(totalLen);
    let pos = 0;
    for (const p of parts) {
      merged.set(p, pos);
      pos += p.length;
    }
    return {
      blob: new Blob([merged], { type: meta.mimeType }),
      meta,
    };
  }

  const entry = await idbGetById(docId);
  if (!entry || entry.ownerScope !== scope) return null;
  return { blob: entry.blob, meta: entry.meta };
}

export async function renameScannedDocument(
  docId: string,
  newName: string,
  ownerScope?: string
): Promise<{ success: boolean; record?: ScannedDocumentRecord; error?: string }> {
  const scope = ownerScope || getScannerOwnerScope();
  const trimmed = newName.trim().slice(0, 80);
  if (!trimmed) {
    return { success: false, error: 'Document name cannot be empty' };
  }

  if (hasAndroidScannerBridge()) {
    try {
      const raw = window.AndroidDocScanner!.renameDocument?.(scope, docId, trimmed) || '{}';
      return JSON.parse(raw);
    } catch {
      return { success: false, error: 'Unable to rename document' };
    }
  }

  const entry = await idbGetById(docId);
  if (!entry || entry.ownerScope !== scope) {
    return { success: false, error: 'Document not found' };
  }
  const { cleanDisplayName, fileName } = sanitizeDocumentFileName(trimmed, entry.meta.format);
  const updatedMeta: ScannedDocumentRecord = {
    ...entry.meta,
    name: cleanDisplayName,
    fileName,
    storageLocation: `Device Storage (${fileName})`,
    updatedAt: Date.now(),
  };
  await idbPutEntry({ ...entry, meta: updatedMeta });
  return { success: true, record: updatedMeta };
}

export async function deleteScannedDocument(docId: string, ownerScope?: string): Promise<boolean> {
  const scope = ownerScope || getScannerOwnerScope();

  if (hasAndroidScannerBridge()) {
    try {
      return Boolean(window.AndroidDocScanner!.deleteDocument?.(scope, docId));
    } catch {
      return false;
    }
  }

  const entry = await idbGetById(docId);
  if (!entry || entry.ownerScope !== scope) return false;
  await idbDeleteById(docId);
  return true;
}

/**
 * Purges ALL local scanned documents (IndexedDB + native Android scanner index/files)
 * belonging strictly to `uid`. Never affects any other user's scope.
 */
export async function purgeScannedDocumentsForUid(uid: string): Promise<number> {
  if (!uid) return 0;
  const scopes = uid.startsWith('guest_')
    ? Array.from(new Set([uid, 'guest_default']))
    : [`uid_${uid}`];

  let deleted = 0;

  if (hasAndroidScannerBridge()) {
    for (const scope of scopes) {
      try {
        const docs = await listScannedDocuments(scope);
        for (const docItem of docs) {
          const ok = window.AndroidDocScanner!.deleteDocument?.(scope, docItem.id);
          if (ok) deleted += 1;
        }
      } catch {
        // ignore native cleanup errors
      }
    }
  }

  for (const key of Array.from(memoryFallbackStore.keys())) {
    const entry = memoryFallbackStore.get(key);
    if (entry && scopes.includes(entry.ownerScope)) {
      memoryFallbackStore.delete(key);
      deleted += 1;
    }
  }

  const db = await openScannerIdb();
  if (db) {
    for (const scope of scopes) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_DOCS, 'readwrite');
          const idx = tx.objectStore(STORE_DOCS).index('ownerScope');
          const cursorReq = idx.openCursor(IDBKeyRange.only(scope));
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor) {
              cursor.delete();
              deleted += 1;
              cursor.continue();
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
    }
    db.close();
  }

  return deleted;
}

export async function shareScannedDocument(docId: string, ownerScope?: string): Promise<boolean> {
  const scope = ownerScope || getScannerOwnerScope();
  if (hasAndroidScannerBridge() && window.AndroidDocScanner?.shareDocumentNative) {
    return Boolean(window.AndroidDocScanner.shareDocumentNative(scope, docId));
  }
  const loaded = await getScannedDocumentBlob(docId, scope);
  if (!loaded) return false;
  return shareBlobNative(loaded.blob, loaded.meta.fileName, loaded.meta.name, loaded.meta.mimeType);
}

export async function exportScannedDocument(docId: string, ownerScope?: string): Promise<boolean> {
  const scope = ownerScope || getScannerOwnerScope();
  if (hasAndroidScannerBridge() && window.AndroidDocScanner?.exportDocumentWithPicker) {
    return Boolean(window.AndroidDocScanner.exportDocumentWithPicker(scope, docId));
  }
  const loaded = await getScannedDocumentBlob(docId, scope);
  if (!loaded) return false;

  // Use browser File System Access Save Picker when available, otherwise trigger local download
  if (typeof window !== 'undefined' && typeof (window as any).showSaveFilePicker === 'function') {
    try {
      const handle = await (window as any).showSaveFilePicker({
        suggestedName: loaded.meta.fileName,
        types: [
          {
            description: loaded.meta.format.toUpperCase(),
            accept: { [loaded.meta.mimeType]: [`.${loaded.meta.format}`] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(loaded.blob);
      await writable.close();
      return true;
    } catch (err: any) {
      if (err?.name === 'AbortError') return false;
    }
  }

  return downloadBlobFile(loaded.blob, loaded.meta.fileName, loaded.meta.mimeType);
}

export async function openScannedDocumentNative(docId: string, ownerScope?: string): Promise<boolean> {
  const scope = ownerScope || getScannerOwnerScope();
  if (hasAndroidScannerBridge() && window.AndroidDocScanner?.openDocumentNative) {
    return Boolean(window.AndroidDocScanner.openDocumentNative(scope, docId));
  }
  return false;
}

export function sortAndFilterDocuments(
  docs: ScannedDocumentRecord[],
  searchQuery: string,
  categoryFilter: DocumentCategory | 'All',
  sortMode: DocumentSortMode
): ScannedDocumentRecord[] {
  const q = searchQuery.trim().toLowerCase();
  const filtered = docs.filter((doc) => {
    if (categoryFilter !== 'All' && doc.category !== categoryFilter) return false;
    if (!q) return true;
    return (
      doc.name.toLowerCase().includes(q) ||
      doc.fileName.toLowerCase().includes(q) ||
      doc.category.toLowerCase().includes(q)
    );
  });

  return filtered.sort((a, b) => {
    switch (sortMode) {
      case 'oldest':
        return (a.createdAt || 0) - (b.createdAt || 0);
      case 'name_asc':
        return a.name.localeCompare(b.name);
      case 'size_desc':
        return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      case 'newest':
      default:
        return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    }
  });
}
