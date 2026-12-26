/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Nepal Gold & Silver Market Rate Manager (नेपाल सुन–चाँदी बजार दर व्यवस्थापक)
 * Handles:
 * 1. Live FENERGOSIDA (Federation of Nepal Gold & Silver Dealers' Association) rates
 * 2. Cloud Firestore synchronization (collection: gold_silver_rates, doc: current)
 * 3. Super Admin & Calendar Manager manual rate updates with RBAC authorization
 * 4. Offline resilience with local storage caching
 */

import { doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import {
  db,
  checkFirestoreDatabaseAvailability,
  isFirestoreNetworkDisabled,
  markFirestoreDatabaseUnavailable,
  OperationType,
  handleFirestoreError,
} from '../firebase/config';
import { isDatabaseNotFoundError } from '../firebase/databaseStatus';
import { adminRoleManager } from './adminRoleManager';
import { UserProfile, Language } from '../types';

export interface MarketRates {
  gold_rate_per_tola: number;
  silver_rate_per_tola: number;
  gold_rate_purity: string;
  silver_rate_purity: string;
  source: string;
  updated_at: number;
  updated_by: string;
  rate_type: 'official' | 'manual' | 'offline';
}

const STORAGE_KEY = 'ghaule_gold_silver_market_rates';

// Default reference market rates (FENERGOSIDA Kathmandu benchmark)
export const DEFAULT_MARKET_RATES: MarketRates = {
  gold_rate_per_tola: 168500, // NPR per tola (24K Chhapawal)
  silver_rate_per_tola: 2150,  // NPR per tola (Fine Silver 999)
  gold_rate_purity: '24K',
  silver_rate_purity: '999',
  source: 'नेपाल सुनचाँदी व्यवसायी महासङ्घ (FENERGOSIDA)',
  updated_at: Date.now(),
  updated_by: 'system_federation',
  rate_type: 'official',
};

type RateListener = (rates: MarketRates) => void;

class GoldSilverRateManager {
  private currentRates: MarketRates = DEFAULT_MARKET_RATES;
  private listeners: Set<RateListener> = new Set();
  private unsubs: (() => void)[] = [];

  constructor() {
    this.restoreLocalCache();
  }

  private restoreLocalCache() {
    if (typeof window === 'undefined') return;
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed: MarketRates = JSON.parse(stored);
        if (parsed.gold_rate_per_tola > 0 && parsed.silver_rate_per_tola > 0) {
          this.currentRates = parsed;
        }
      }
    } catch (e) {
      console.warn('Error restoring gold & silver market rate cache:', e);
    }
  }

  private saveLocalCache(rates: MarketRates) {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(rates));
    } catch {
      // ignore
    }
  }

  private listenerActive = false;
  private onlineHookRegistered = false;

  private isDeviceOnline(): boolean {
    if (typeof window === 'undefined') return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    try {
      if ((window as any).AndroidSharedHisab?.isNetworkConnected?.() === false) return false;
    } catch {
      // Ignore bridge errors
    }
    return true;
  }

  public startCloudSync(): void {
    this.initFirestoreListener();
  }

  public async refreshFromCloud(): Promise<void> {
    if (
      typeof window === 'undefined' ||
      (globalThis as any).__GHAULE_OFFLINE_TEST__ ||
      !this.isDeviceOnline() ||
      isFirestoreNetworkDisabled()
    ) {
      return;
    }
    this.initFirestoreListener();
    try {
      const availability = await checkFirestoreDatabaseAvailability();
      if (!availability.firestoreAvailable || isFirestoreNetworkDisabled()) return;
      const snap = await getDoc(doc(db, 'gold_silver_rates', 'current'));
      if (snap.exists()) {
        const data = snap.data() as MarketRates;
        if (data.gold_rate_per_tola > 0 && data.silver_rate_per_tola > 0) {
          this.currentRates = {
            ...data,
            rate_type: data.rate_type || 'official',
          };
          this.saveLocalCache(this.currentRates);
          this.notifyListeners();
        }
      }
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'not-found' || isDatabaseNotFoundError(err)) {
        await markFirestoreDatabaseUnavailable(err);
      }
    }
  }

  private initFirestoreListener() {
    if (
      typeof window === 'undefined' ||
      (globalThis as any).__GHAULE_OFFLINE_TEST__ ||
      this.listenerActive ||
      isFirestoreNetworkDisabled()
    ) {
      return;
    }

    if (!this.isDeviceOnline()) {
      if (!this.onlineHookRegistered) {
        this.onlineHookRegistered = true;
        const onOnline = () => {
          this.onlineHookRegistered = false;
          window.removeEventListener('online', onOnline);
          this.initFirestoreListener();
          void this.refreshFromCloud();
        };
        window.addEventListener('online', onOnline, { once: true });
      }
      return;
    }

    this.listenerActive = true;
    void checkFirestoreDatabaseAvailability().then((availability) => {
      if (!availability.firestoreAvailable || isFirestoreNetworkDisabled()) {
        this.listenerActive = false;
        return;
      }
      try {
        const rateRef = doc(db, 'gold_silver_rates', 'current');
        const unsub = onSnapshot(
          rateRef,
          (snap) => {
            if (snap.exists()) {
              const data = snap.data() as MarketRates;
              if (data.gold_rate_per_tola > 0 && data.silver_rate_per_tola > 0) {
                this.currentRates = {
                  ...data,
                  rate_type: data.rate_type || 'official',
                };
                this.saveLocalCache(this.currentRates);
                this.notifyListeners();
              }
            } else {
              // Document doesn't exist yet, seed with initial rates if admin
              this.seedInitialRatesIfAdmin();
            }
          },
          (err: any) => {
            const code = String(err?.code || '');
            if (code === 'not-found' || isDatabaseNotFoundError(err)) {
              unsub();
              this.listenerActive = false;
              void markFirestoreDatabaseUnavailable(err);
              return;
            }
            console.warn('[Gold/Silver Rate Listener Notice (Offline/Fallback)]:', err.message);
          }
        );
        this.unsubs.push(unsub);
      } catch (e) {
        this.listenerActive = false;
        console.warn('Could not initialize firestore rate listener:', e);
      }
    });
  }

  private async seedInitialRatesIfAdmin() {
    try {
      if (adminRoleManager.isAdmin()) {
        const rateRef = doc(db, 'gold_silver_rates', 'current');
        await setDoc(rateRef, DEFAULT_MARKET_RATES, { merge: true });
      }
    } catch {
      // ignore
    }
  }

  public subscribe(listener: RateListener): () => void {
    this.listeners.add(listener);
    listener(this.currentRates);
    this.initFirestoreListener();
    return () => this.listeners.delete(listener);
  }

  private notifyListeners() {
    this.listeners.forEach((l) => l(this.currentRates));
  }

  public getRates(): MarketRates {
    return this.currentRates;
  }

  /**
   * Super Admin Exclusive: Update official or manual market rates
   */
  public async updateRates(
    updates: Partial<MarketRates>,
    actor: UserProfile | null
  ): Promise<{ success: boolean; error?: string }> {
    if (!adminRoleManager.isSuperAdmin()) {
      return {
        success: false,
        error: 'Unauthorized: Only the authenticated Admin (Owner) can update market rates.',
      };
    }

    const goldRate = Number(updates.gold_rate_per_tola || this.currentRates.gold_rate_per_tola);
    const silverRate = Number(updates.silver_rate_per_tola || this.currentRates.silver_rate_per_tola);

    if (goldRate <= 0 || silverRate <= 0) {
      return { success: false, error: 'Rates must be greater than zero.' };
    }

    const newRates: MarketRates = {
      gold_rate_per_tola: goldRate,
      silver_rate_per_tola: silverRate,
      gold_rate_purity: updates.gold_rate_purity || '24K',
      silver_rate_purity: updates.silver_rate_purity || '999',
      source: updates.source || 'नेपाल सुनचाँदी व्यवसायी महासङ्घ (FENERGOSIDA)',
      updated_at: Date.now(),
      updated_by: actor?.email || 'admin',
      rate_type: updates.rate_type || 'manual',
    };

    const prevRates = { ...this.currentRates };
    this.currentRates = newRates;
    this.saveLocalCache(newRates);
    this.notifyListeners();

    if ((globalThis as any).__GHAULE_OFFLINE_TEST__ || !this.isDeviceOnline() || isFirestoreNetworkDisabled()) {
      return { success: true };
    }

    // Persist to Cloud Firestore so all mobile devices receive the update
    try {
      const rateRef = doc(db, 'gold_silver_rates', 'current');
      await setDoc(rateRef, newRates, { merge: true });
      return { success: true };
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'permission-denied') {
        try {
          handleFirestoreError(err, OperationType.WRITE, 'gold_silver_rates/current');
        } catch {
          // Handled below
        }
      }
      this.currentRates = prevRates;
      this.saveLocalCache(prevRates);
      this.notifyListeners();
      return {
        success: false,
        error:
          code === 'permission-denied'
            ? 'Cloud save permission denied. Please re-verify Admin Google Sign-In.'
            : err?.message || 'Unable to sync Gold/Silver rates to cloud.',
      };
    }
  }

  /**
   * Formats relative or absolute update time
   */
  public formatLastUpdated(timestamp: number, lang: Language): string {
    const diff = Math.floor((Date.now() - timestamp) / 1000);
    if (diff < 60) {
      return lang === 'ne' ? 'भर्खरै अपडेट' : lang === 'hi' ? 'अभी अपडेट हुआ' : 'Just now';
    }
    const mins = Math.floor(diff / 60);
    if (mins < 60) {
      return lang === 'ne'
        ? `${mins} मिनेट अघि`
        : lang === 'hi'
        ? `${mins} मिनट पहले`
        : `${mins}m ago`;
    }
    const hours = Math.floor(mins / 60);
    if (hours < 24) {
      return lang === 'ne'
        ? `${hours} घण्टा अघि`
        : lang === 'hi'
        ? `${hours} घंटे पहले`
        : `${hours}h ago`;
    }
    const d = new Date(timestamp);
    return d.toLocaleDateString(lang === 'ne' || lang === 'hi' ? 'ne-NP' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}

export const goldSilverRateManager = new GoldSilverRateManager();
