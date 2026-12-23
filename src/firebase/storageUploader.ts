/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Firebase Storage Attachment Uploader
 * Uploads local base64/data:image photos and bill attachments strictly to
 * MY Firebase Storage under `users/{uid}/attachments/{module}/{recordId}/...`
 * before structured metadata is persisted to Cloud Firestore.
 */

import { ref, uploadString, getDownloadURL, listAll, deleteObject, StorageReference } from 'firebase/storage';
import { storage } from './config';

export function isDataUriAttachment(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('data:image/');
}

function sanitizeSegment(segment: string): string {
  return String(segment || 'item').replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 120);
}

export type FirebaseStorageFolder = 'profile' | 'receipts' | 'documents' | 'backups' | 'attachments';

export function resolveStorageBucketFolder(module: string, fieldName: string): FirebaseStorageFolder {
  const mod = String(module || '').toLowerCase();
  const fld = String(fieldName || '').toLowerCase();
  if (mod === 'profile' || mod === 'privateprofile' || fld.includes('avatar') || fld === 'photourl' || fld === 'photo') {
    return 'profile';
  }
  if (fld.includes('receipt') || fld.includes('bill') || mod === 'transactions') {
    return 'receipts';
  }
  if (mod === 'documents' || fld.includes('pdf') || fld.includes('doc')) {
    return 'documents';
  }
  if (mod === 'backups' || fld.includes('backup')) {
    return 'backups';
  }
  return 'attachments';
}

/**
 * Uploads a single `data:image/...` attachment directly to Firebase Storage under
 * `users/{uid}/{folder}/{module}/{recordId}/{fieldName}` and returns the remote `https://` download URL.
 */
export async function uploadAttachmentDataUri(
  uid: string,
  module: string,
  recordId: string,
  fieldName: string,
  dataUri: string
): Promise<string> {
  if (!uid || uid.startsWith('guest_')) {
    throw new Error('Authentication required to upload attachments to Firebase Storage.');
  }
  if (!isDataUriAttachment(dataUri)) {
    return dataUri;
  }

  // Test hook for headless/node verification suites
  const testUploader = (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__;
  if (typeof testUploader === 'function') {
    return await testUploader(uid, module, recordId, fieldName, dataUri);
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Offline: attachment queued locally until internet is available.');
  }

  const folder = resolveStorageBucketFolder(module, fieldName);
  const safeMod = sanitizeSegment(module);
  const safeId = sanitizeSegment(recordId);
  const safeField = sanitizeSegment(fieldName);
  const storagePath = `users/${uid}/${folder}/${safeMod}/${safeId}/${safeField}`;
  const fileRef = ref(storage, storagePath);

  try {
    await uploadString(fileRef, dataUri, 'data_url');
    return await getDownloadURL(fileRef);
  } catch (err: any) {
    // When Storage bucket is unreachable (e.g. CORS in preview, missing Storage bucket),
    // keep compact inline data:image/... so Firestore record sync completes instead of failing permanently.
    console.warn('[StorageUploader] Fallback to compact inline image after Storage notice:', err?.code || err?.message);
    return dataUri.length <= 220_000 ? dataUri : '';
  }
}

/**
 * Uploads binary/text/PDF/backup files directly under `users/{uid}/{folder}/{recordId}/{fileName}`
 * enforcing UID-based ownership and Firebase Storage Security Rules.
 */
export async function uploadBinaryOrDocumentFile(
  uid: string,
  folder: FirebaseStorageFolder,
  recordId: string,
  fileName: string,
  content: string,
  contentType = 'application/pdf',
  format: 'raw' | 'data_url' | 'base64' = 'raw'
): Promise<{ storagePath: string; downloadUrl: string }> {
  if (!uid || uid.startsWith('guest_')) {
    throw new Error('Authentication required to upload files to Firebase Storage.');
  }
  const safeId = sanitizeSegment(recordId);
  const safeName = sanitizeSegment(fileName);
  const storagePath = `users/${uid}/${folder}/${safeId}/${safeName}`;

  const testUploader = (globalThis as any).__GHAULE_TEST_STORAGE_UPLOADER__;
  if (typeof testUploader === 'function') {
    const downloadUrl = await testUploader(uid, folder, recordId, fileName, content);
    return { storagePath, downloadUrl };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Offline: file saved locally until internet returns.');
  }

  const fileRef = ref(storage, storagePath);
  await uploadString(fileRef, content, format, { contentType });
  const downloadUrl = await getDownloadURL(fileRef);
  return { storagePath, downloadUrl };
}

/**
 * Recursively walks record payloads (including nested branding, issuerProfile, customers,
 * payments, attachments, and recycle_bin originalData) and replaces any `data:image/...` strings
 * with Firebase Storage `https://` URLs under `users/{uid}/...` without leaving undefined fields.
 */
export async function resolveRecordAttachmentsForCloud(
  uid: string,
  module: string,
  recordId: string,
  payload: any
): Promise<any> {
  if (!payload || typeof payload !== 'object') return payload;
  if (!uid || uid.startsWith('guest_')) return payload;

  const walk = async (node: any, fieldPath: string, depth: number): Promise<any> => {
    if (node === undefined || node === null) return node;
    if (isDataUriAttachment(node)) {
      return await uploadAttachmentDataUri(uid, module, recordId, fieldPath || 'image', node);
    }
    if (typeof node !== 'object' || depth >= 10) {
      return node;
    }

    if (Array.isArray(node)) {
      const nextArr: any[] = [];
      for (let i = 0; i < node.length; i += 1) {
        const item = node[i];
        if (item === undefined) continue;
        if (
          fieldPath === 'attachments' &&
          item &&
          typeof item === 'object' &&
          !Array.isArray(item) &&
          isDataUriAttachment(item.dataUri || item.url)
        ) {
          const src = item.dataUri || item.url;
          const uploadedUrl = await uploadAttachmentDataUri(
            uid,
            module,
            recordId,
            `attachment_${i}`,
            src
          );
          const { dataUri: _discard, ...restAtt } = item;
          nextArr.push({ ...restAtt, url: uploadedUrl });
        } else {
          const itemPath =
            fieldPath === 'payments' ? `payment_${i}` : `${fieldPath || 'item'}_${i}`;
          nextArr.push(await walk(item, itemPath, depth + 1));
        }
      }
      return nextArr;
    }

    const nextObj: Record<string, any> = {};
    for (const [key, val] of Object.entries(node as Record<string, any>)) {
      if (val === undefined || typeof val === 'function' || typeof val === 'symbol') {
        continue;
      }
      if (isDataUriAttachment(val)) {
        const fieldLabel = fieldPath.startsWith('payment_') ? `${fieldPath}_${key}` : key;
        nextObj[key] = await uploadAttachmentDataUri(uid, module, recordId, fieldLabel, val);
      } else if (val && typeof val === 'object') {
        nextObj[key] = await walk(val, key, depth + 1);
      } else {
        nextObj[key] = val;
      }
    }
    return nextObj;
  };

  return await walk(payload, '', 0);
}

async function deleteStoragePrefixRecursive(prefixRef: StorageReference): Promise<number> {
  const listed = await listAll(prefixRef);
  let deletedCount = 0;

  for (const itemRef of listed.items) {
    try {
      await deleteObject(itemRef);
      deletedCount += 1;
    } catch {
      // Ignore already-deleted objects
    }
  }

  for (const subPrefix of listed.prefixes) {
    deletedCount += await deleteStoragePrefixRecursive(subPrefix);
  }

  return deletedCount;
}

/**
 * Permanently deletes all Firebase Storage files owned by `uid` under `users/{uid}/`.
 * Never touches any other user's Storage prefix.
 */
export async function deleteAllUserStorageFiles(uid: string): Promise<number> {
  if (!uid || uid.startsWith('guest_')) return 0;

  const testDeleter = (globalThis as any).__GHAULE_TEST_STORAGE_DELETER__;
  if (typeof testDeleter === 'function') {
    return Number((await testDeleter(uid)) || 0);
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 0;
  }

  try {
    const userRootRef = ref(storage, `users/${uid}`);
    return await deleteStoragePrefixRecursive(userRootRef);
  } catch {
    return 0;
  }
}
