/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Central Firebase Cloud Synchronization for Hamro Pasal
 * All shop, customer, product, order, and payment records save offline-first in Room
 * and synchronize directly to MY Firebase under `users/{uid}/hamroPasal/{recordId}`
 * with attachments uploaded to Firebase Storage `users/{uid}/attachments/hamroPasal/...`.
 */

import { collection, deleteDoc, doc, getDoc, onSnapshot, setDoc, Unsubscribe } from 'firebase/firestore';
import { auth, db } from '../../firebase/config';
import {
  buildSanitizedUserRecordEnvelope,
  coerceFiniteTimestamp,
} from '../../firebase/firestoreSanitizer';
import { resolveRecordAttachmentsForCloud } from '../../firebase/storageUploader';
import { syncEngine } from '../../firebase/syncEngine';
import { offlineRoomDb, type OfflineRoomRecord } from '../../utils/offlineRoomDb';
import { userDriveCrypto } from '../../security/userDriveCrypto';
import { ShopProfile, CustomerRecord, CustomerOrder, CustomerPaymentRecord } from '../types';

class PasalFirestoreSyncEngine {
  private activeUnsubscribers: Unsubscribe[] = [];

  private getCurrentUid(): string | null {
    const testUid = (globalThis as any).__GHAULE_TEST_AUTH_UID__;
    if (typeof testUid === 'string' && testUid) return testUid;
    return auth.currentUser?.uid || null;
  }

  /**
   * Core offline-first upload handler invoked by SyncEngine for Hamro Pasal Room records.
   * Resolves attachments to Firebase Storage and persists to Firestore `users/{uid}/hamroPasal/{recordId}`.
   */
  public async uploadRoomRecordToCloud(uid: string, rec: OfflineRoomRecord): Promise<boolean> {
    if (!uid || uid.startsWith('guest_')) return false;
    if ((globalThis as any).__GHAULE_OFFLINE_TEST__) {
      throw new Error('Device offline (test simulation)');
    }
    const activeUid = this.getCurrentUid();
    if (!activeUid || activeUid !== uid || rec.ownerUid !== uid) {
      throw new Error('UID ownership mismatch on Hamro Pasal Firebase upload');
    }

    const safeId = String(rec.recordId).replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 150);
    const isDelete = rec.action === 'delete' || rec.deleted === true;
    const testTransport = (globalThis as any).__GHAULE_TEST_FIRESTORE_TRANSPORT__;

    if (isDelete) {
      if (typeof testTransport?.deleteRecord === 'function') {
        await testTransport.deleteRecord(uid, 'hamroPasal', safeId);
        if (safeId !== rec.recordId) {
          await testTransport.deleteRecord(uid, 'hamroPasal', rec.recordId);
        }
      } else if (testTransport?.writeRecord) {
        await testTransport.writeRecord(uid, 'hamroPasal', safeId, {
          id: safeId,
          ownerUid: uid,
          module: 'hamroPasal',
          action: 'delete',
          deleted: true,
          updatedAt: Number(rec.updatedAt || Date.now()),
        });
      } else {
        const docRef = doc(db, 'users', uid, 'hamroPasal', safeId);
        try {
          const snap = await getDoc(docRef);
          if (snap.exists()) {
            await deleteDoc(docRef);
          }
        } catch (err: any) {
          if (err?.code !== 'not-found') throw err;
        }
      }
      return true;
    }

    const now = Date.now();
    const resolvedData =
      rec.payload && typeof rec.payload === 'object'
        ? await resolveRecordAttachmentsForCloud(uid, 'hamroPasal', safeId, {
            ...rec.payload,
            ownerUid: uid,
          })
        : { id: rec.recordId, ownerUid: uid };

    const encryptedData = await userDriveCrypto.encryptRecordPayload(uid, {
      module: 'hamroPasal',
      recordId: safeId,
      version: rec.version || 1,
      payload: resolvedData,
    });

    const envelope = buildSanitizedUserRecordEnvelope({
      uid,
      module: 'hamroPasal',
      recordId: safeId,
      payload: encryptedData,
      version: rec.version,
      updatedAt: coerceFiniteTimestamp(rec.updatedAt, now),
      syncedAt: now,
      action: 'set',
      deleted: false,
    });

    if (testTransport?.writeRecord) {
      await testTransport.writeRecord(uid, 'hamroPasal', safeId, envelope);
    } else {
      await setDoc(doc(db, 'users', uid, 'hamroPasal', safeId), envelope);
    }

    return true;
  }

  private isLiveSyncEnabled(): boolean {
    const uid = this.getCurrentUid();
    if (!uid || uid.startsWith('guest_')) return false;
    if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return false;
    return true;
  }

  public async syncShopToCloud(shop: ShopProfile): Promise<boolean> {
    if (!this.isLiveSyncEnabled()) return false;
    const uid = this.getCurrentUid();
    if (!uid || (globalThis as any).__GHAULE_OFFLINE_TEST__) {
      return false;
    }
    try {
      await syncEngine.pushItemChange(
        uid,
        'hamroPasal',
        `shop_${shop.id}`,
        { ...shop, ownerUid: uid, __pasalEntityType: 'shop', __pasalShopId: shop.id, updatedAt: Date.now() },
        'set'
      );
      return true;
    } catch {
      return false;
    }
  }

  public async syncCustomerToCloud(customer: CustomerRecord): Promise<boolean> {
    if (!this.isLiveSyncEnabled()) return false;
    const uid = this.getCurrentUid();
    if (!uid || (globalThis as any).__GHAULE_OFFLINE_TEST__) {
      return false;
    }
    try {
      await syncEngine.pushItemChange(
        uid,
        'hamroPasal',
        `customer_${customer.shopId}_${customer.id}`,
        { ...customer, ownerUid: uid, __pasalEntityType: 'customer', __pasalShopId: customer.shopId, updatedAt: Date.now() },
        'set'
      );
      return true;
    } catch {
      return false;
    }
  }

  public async syncOrderToCloud(order: CustomerOrder): Promise<boolean> {
    if (!this.isLiveSyncEnabled()) return false;
    const uid = this.getCurrentUid();
    if (!uid || (globalThis as any).__GHAULE_OFFLINE_TEST__) {
      return false;
    }
    try {
      await syncEngine.pushItemChange(
        uid,
        'hamroPasal',
        `order_${order.shopId}_${order.id}`,
        { ...order, ownerUid: uid, __pasalEntityType: 'order', __pasalShopId: order.shopId, updatedAt: Date.now() },
        'set'
      );
      return true;
    } catch {
      return false;
    }
  }

  public async syncPaymentToCloud(payment: CustomerPaymentRecord): Promise<boolean> {
    if (!this.isLiveSyncEnabled()) return false;
    const uid = this.getCurrentUid();
    if (!uid || (globalThis as any).__GHAULE_OFFLINE_TEST__) {
      return false;
    }
    try {
      await syncEngine.pushItemChange(
        uid,
        'hamroPasal',
        `payment_${payment.shopId}_${payment.id}`,
        { ...payment, ownerUid: uid, __pasalEntityType: 'payment', __pasalShopId: payment.shopId, updatedAt: Date.now() },
        'set'
      );
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Subscribes to live Firestore & SyncEngine updates for Hamro Pasal under `users/{uid}/hamroPasal`.
   */
  public startLiveShopSync(_shopId: string, onUpdate?: () => void) {
    this.stopLiveShopSync();
    if (!this.isLiveSyncEnabled()) {
      return;
    }
    const uid = this.getCurrentUid();
    if (!uid || (globalThis as any).__GHAULE_OFFLINE_TEST__) {
      return;
    }

    const unsubSync = syncEngine.onDataUpdate((category) => {
      if (category === 'hamroPasal' && onUpdate) {
        onUpdate();
      }
    });
    this.activeUnsubscribers.push(unsubSync);

    if (auth.currentUser?.uid === uid) {
      try {
        const unsubSnap = onSnapshot(
          collection(db, 'users', uid, 'hamroPasal'),
          (snap) => {
            if (snap.metadata.hasPendingWrites) return;
            const changes = snap.docChanges();
            void (async () => {
              let changed = false;
              for (const change of changes) {
                const raw = change.doc.data() as any;
                if (!raw || (raw.ownerUid && raw.ownerUid !== uid)) continue;
                const recId = String(raw.id || change.doc.id);
                const isDel = change.type === 'removed' || raw.action === 'delete' || raw.deleted === true;
                const rawInner = raw.data && typeof raw.data === 'object' ? raw.data : raw;
                let payload = rawInner;
                if (!isDel && userDriveCrypto.isE2eeEnvelope(rawInner)) {
                  try {
                    payload = await userDriveCrypto.decryptRecordPayload(uid, rawInner, {
                      module: 'hamroPasal',
                      recordId: recId,
                      version: Number(raw.version || 1),
                    });
                  } catch {
                    continue;
                  }
                }
                const merged = offlineRoomDb.upsertRemoteSynced({
                  ownerUid: uid,
                  module: 'hamroPasal',
                  recordId: recId,
                  collectionPath: `users/${uid}/hamroPasal/${recId}`,
                  payload,
                  updatedAt: Number(raw.updatedAt || payload?.updatedAt || Date.now()),
                  version: Number(raw.version || 1),
                  action: isDel ? 'delete' : 'set',
                  deleted: isDel,
                });
                if (merged) changed = true;
              }
              if (changed && onUpdate) onUpdate();
            })();
          },
          () => {}
        );
        this.activeUnsubscribers.push(unsubSnap);
      } catch {}
    }
  }

  public stopLiveShopSync() {
    this.activeUnsubscribers.forEach((unsub) => {
      try {
        unsub();
      } catch {}
    });
    this.activeUnsubscribers = [];
  }
}

export const pasalFirestoreSync = new PasalFirestoreSyncEngine();
