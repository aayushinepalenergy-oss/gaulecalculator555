import { CalculationHistoryItem, CustomerItem, MilkDiaryEntry, NoteItem, Language, Currency, ByajLedgerEntry, ByajPayment, ByajEditChange, ByajEditLog } from '../types';
import { authManager } from './authManager';
import { syncEngine } from '../firebase/syncEngine';
import { formatDateToBS } from './nepaliCalendar';
import { getActiveUserSlipIdentity } from './userIdentityHelper';
import {
  moveToRecycleBin,
  isPermanentlyDeletedTombstone,
  isRecordActiveInRecycleBin,
} from './recycleBinEngine';
import { offlineRoomDb } from './offlineRoomDb';
import {
  DEFAULT_BYAJ_AUTO_TIME,
  calculateByajEntryMetrics,
  computeByajCutoffIso,
  getLocalTodayIso,
  normalizeByajAutoTime,
} from './byajAutoEngine';
import { emitUnifiedNotification } from './unifiedNotifications';

function persistRecordForActiveUser(
  module: string,
  recordId: string,
  payload: any,
  action: 'set' | 'delete'
): void {
  const user = authManager.getCurrentUser();
  if (!user) return;
  if (!user.isGuest) {
    syncEngine.pushItemChange(user.uid, module as any, recordId, payload, action);
  } else {
    offlineRoomDb.saveGuestLocalRecord({
      ownerUid: user.uid,
      module,
      recordId,
      action,
      payload,
    });
  }
}

const BASE_KEYS = {
  LANGUAGE: 'lang',
  CURRENCY: 'currency',
  PINNED: 'pinned_tools',
  RECENT_TOOLS: 'recent_tools',
  HISTORY: 'calc_history',
  NOTES: 'notes',
  CUSTOMERS: 'customers',
  MILK_DIARY: 'milk_diary',
  BYAJ_LEDGER: 'byaj_ledger',
  HAS_SEEN_STARTUP: 'has_seen_startup',
};

function getKey(baseKey: string): string {
  const prefix = authManager.getActiveStoragePrefix();
  return `${prefix}${baseKey}`;
}

const parsedJsonCache = new Map<string, { raw: string; value: unknown }>();

function readJsonCached<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  const raw = localStorage.getItem(key);
  if (!raw) {
    parsedJsonCache.delete(key);
    return fallback;
  }
  const hit = parsedJsonCache.get(key);
  if (hit && hit.raw === raw) {
    return (Array.isArray(hit.value) ? hit.value.slice() : hit.value) as T;
  }
  try {
    const parsed = JSON.parse(raw) as T;
    parsedJsonCache.set(key, { raw, value: parsed });
    return (Array.isArray(parsed) ? parsed.slice() : parsed) as T;
  } catch {
    parsedJsonCache.delete(key);
    return fallback;
  }
}

function writeJsonCached<T>(key: string, value: T): void {
  const raw = JSON.stringify(value);
  localStorage.setItem(key, raw);
  parsedJsonCache.set(key, { raw, value: Array.isArray(value) ? value.slice() : value });
}

// Seamless legacy migration helper
function migrateLegacyIfPresent(legacyKey: string, newKey: string) {
  if (typeof window === 'undefined') return;
  const legacyVal = localStorage.getItem(legacyKey);
  const newVal = localStorage.getItem(newKey);
  if (legacyVal && !newVal) {
    localStorage.setItem(newKey, legacyVal);
  }
}

export function getStoredLanguage(): Language {
  if (typeof window === 'undefined') return 'en';
  migrateLegacyIfPresent('ghaule_lang', getKey(BASE_KEYS.LANGUAGE));
  return (localStorage.getItem(getKey(BASE_KEYS.LANGUAGE)) as Language) ||
    (localStorage.getItem('ghaule_lang') as Language) ||
    'en';
}

export function setStoredLanguage(lang: Language): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(getKey(BASE_KEYS.LANGUAGE), lang);
  localStorage.setItem('ghaule_lang', lang);
}

export function getStoredCurrency(): Currency {
  if (typeof window === 'undefined') return 'NPR';
  return (localStorage.getItem(getKey(BASE_KEYS.CURRENCY)) as Currency) || 'NPR';
}

export function setStoredCurrency(curr: Currency): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(getKey(BASE_KEYS.CURRENCY), curr);
  persistRecordForActiveUser('settings', 'prefs', { currency: curr }, 'set');
}

const PERMANENTLY_REMOVED_TOOL_IDS = new Set([
  'land-area',
  'unit-conv',
  'cement-calc',
  'paint-calc',
  'land-valuation',
  'doc-scanner',
  'bank_investment',
]);

export function getStoredPinnedTools(): string[] {
  const defaultPinned = ['doodh', 'byaj', 'price-weight', 'gold-silver'];
  if (typeof window === 'undefined') return defaultPinned;
  const parsed = readJsonCached<unknown>(getKey(BASE_KEYS.PINNED), null);
  return Array.isArray(parsed)
    ? parsed.filter((id) => typeof id === 'string' && id !== 'nepali-patro' && !PERMANENTLY_REMOVED_TOOL_IDS.has(id))
    : defaultPinned;
}

export function setStoredPinnedTools(tools: string[]): void {
  if (typeof window === 'undefined') return;
  writeJsonCached(getKey(BASE_KEYS.PINNED), tools);
  persistRecordForActiveUser('settings', 'prefs', { pinned: tools }, 'set');
}

export function getStoredRecentTools(): string[] {
  if (typeof window === 'undefined') return [];
  const parsed = readJsonCached<unknown>(getKey(BASE_KEYS.RECENT_TOOLS), null);
  return Array.isArray(parsed)
    ? parsed.filter((id) => typeof id === 'string' && !PERMANENTLY_REMOVED_TOOL_IDS.has(id))
    : [];
}

export function recordRecentTool(toolId: string): string[] {
  if (PERMANENTLY_REMOVED_TOOL_IDS.has(toolId)) return getStoredRecentTools();
  const existing = getStoredRecentTools().filter((id) => id !== toolId);
  const updated = [toolId, ...existing].slice(0, 8);
  if (typeof window !== 'undefined') {
    writeJsonCached(getKey(BASE_KEYS.RECENT_TOOLS), updated);
  }
  return updated;
}

// ----------------- CALCULATION HISTORY -----------------
export function getStoredHistory(): CalculationHistoryItem[] {
  return readJsonCached<CalculationHistoryItem[]>(getKey(BASE_KEYS.HISTORY), []);
}

export function saveCalculationToHistory(
  item: Omit<CalculationHistoryItem, 'id' | 'timestamp'>
): CalculationHistoryItem {
  const history = getStoredHistory();
  const activeId = getActiveUserSlipIdentity();
  const enrichedDetails: Record<string, any> = {
    ...(item.details || {}),
    ...(activeId.name ? { issuerName: activeId.name } : {}),
    ...(activeId.phoneNumber ? { issuerPhone: activeId.phoneNumber } : {}),
    ...(activeId.address ? { issuerAddress: activeId.address } : {}),
    ...(activeId.is100Verified ? { issuerVerified100: true } : {}),
  };

  const newItem: CalculationHistoryItem = {
    ...item,
    details: enrichedDetails,
    id: `calc_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
    timestamp: Date.now(),
  };
  const updated = [newItem, ...history];
  localStorage.setItem(getKey(BASE_KEYS.HISTORY), JSON.stringify(updated));

  persistRecordForActiveUser('history', newItem.id, newItem, 'set');

  return newItem;
}

export function deleteHistoryItem(id: string): void {
  const history = getStoredHistory();
  const target = history.find((h) => h.id === id);
  if (target) {
    moveToRecycleBin({
      originalCollection: 'history',
      originalDocumentId: target.id,
      originalSubType: 'calc_history',
      recordName: target.title || target.toolName || 'Calculation',
      recordType: 'Calculation History',
      originalModule: 'History',
      originalData: target,
    });
  }
  const updated = history.filter((h) => h.id !== id);
  localStorage.setItem(getKey(BASE_KEYS.HISTORY), JSON.stringify(updated));

  persistRecordForActiveUser('history', id, null, 'delete');
}

export function clearAllHistory(): void {
  const history = getStoredHistory();
  history.forEach((item) => {
    moveToRecycleBin({
      originalCollection: 'history',
      originalDocumentId: item.id,
      originalSubType: 'calc_history',
      recordName: item.title || item.toolName || 'Calculation',
      recordType: 'Calculation History',
      originalModule: 'History',
      originalData: item,
    });
  });
  localStorage.setItem(getKey(BASE_KEYS.HISTORY), JSON.stringify([]));

  history.forEach((item) => {
    persistRecordForActiveUser('history', item.id, null, 'delete');
  });
}

// ----------------- NOTES STORAGE -----------------
export function getStoredNotes(): NoteItem[] {
  return readJsonCached<NoteItem[]>(getKey(BASE_KEYS.NOTES), []);
}

export function saveNote(
  note: Omit<NoteItem, 'id' | 'createdAt' | 'updatedAt'>,
  editId?: string
): NoteItem {
  const notes = getStoredNotes();
  const now = Date.now();
  let targetNote: NoteItem;

  if (editId) {
    const updated = notes.map((n) => {
      if (n.id === editId) {
        targetNote = { ...n, ...note, updatedAt: now };
        return targetNote;
      }
      return n;
    });
    localStorage.setItem(getKey(BASE_KEYS.NOTES), JSON.stringify(updated));
    targetNote = updated.find((n) => n.id === editId)!;
  } else {
    targetNote = {
      ...note,
      id: `note_${now}_${Math.random().toString(36).substr(2, 5)}`,
      createdAt: now,
      updatedAt: now,
    };
    localStorage.setItem(getKey(BASE_KEYS.NOTES), JSON.stringify([targetNote, ...notes]));
  }

  persistRecordForActiveUser('notes', targetNote.id, targetNote, 'set');

  return targetNote;
}

export function deleteNote(id: string): void {
  const notes = getStoredNotes();
  const target = notes.find((n) => n.id === id);
  if (target) {
    moveToRecycleBin({
      originalCollection: 'notes',
      originalDocumentId: target.id,
      originalSubType: 'note',
      recordName: target.title || 'Untitled Note',
      recordType: 'Note',
      originalModule: 'Notebook',
      originalData: target,
    });
  }
  const updated = notes.filter((n) => n.id !== id);
  localStorage.setItem(getKey(BASE_KEYS.NOTES), JSON.stringify(updated));

  persistRecordForActiveUser('notes', id, null, 'delete');
}

// ----------------- CUSTOMER LEDGER STORAGE -----------------
export function getStoredCustomers(): CustomerItem[] {
  return readJsonCached<CustomerItem[]>(getKey(BASE_KEYS.CUSTOMERS), []);
}

export function saveCustomer(
  customer: Omit<CustomerItem, 'id' | 'updatedAt'>,
  editId?: string
): CustomerItem {
  const customers = getStoredCustomers();
  const now = Date.now();
  let targetCustomer: CustomerItem;

  if (editId) {
    const updated = customers.map((c) => {
      if (c.id === editId) {
        targetCustomer = { ...c, ...customer, updatedAt: now };
        return targetCustomer;
      }
      return c;
    });
    localStorage.setItem(getKey(BASE_KEYS.CUSTOMERS), JSON.stringify(updated));
    targetCustomer = updated.find((c) => c.id === editId)!;
  } else {
    targetCustomer = {
      ...customer,
      id: `cust_${now}_${Math.random().toString(36).substr(2, 5)}`,
      updatedAt: now,
    };
    localStorage.setItem(getKey(BASE_KEYS.CUSTOMERS), JSON.stringify([targetCustomer, ...customers]));
  }

  persistRecordForActiveUser('savedRecords', targetCustomer.id, targetCustomer, 'set');

  emitUnifiedNotification({
    title: editId ? 'Hisab Updated' : 'New Hisab Saved',
    message: `${targetCustomer.name || 'Customer'} ledger saved.`,
    type: editId ? 'hisab_updated' : 'hisab_saved',
    relatedModule: 'khata',
    relatedRecordId: targetCustomer.id,
    dedupKey: `khata_${targetCustomer.id}_${editId ? 'upd' : 'new'}`,
    dedupWindowMs: 10_000,
    triggerOsPush: false,
    triggerAlertCue: false,
  });

  return targetCustomer;
}

export function deleteCustomer(id: string): void {
  const customers = getStoredCustomers();
  const target = customers.find((c) => c.id === id);
  if (target) {
    moveToRecycleBin({
      originalCollection: 'savedRecords',
      originalDocumentId: target.id,
      originalSubType: 'customer',
      recordName: target.name || 'Customer',
      recordType: 'Customer Ledger',
      originalModule: 'Khata',
      originalData: target,
    });
  }
  const updated = customers.filter((c) => c.id !== id);
  localStorage.setItem(getKey(BASE_KEYS.CUSTOMERS), JSON.stringify(updated));

  persistRecordForActiveUser('savedRecords', id, null, 'delete');
}

// ----------------- MILK DIARY STORAGE -----------------
export function getStoredMilkDiary(): MilkDiaryEntry[] {
  return readJsonCached<MilkDiaryEntry[]>(getKey(BASE_KEYS.MILK_DIARY), []);
}

export function saveMilkDiaryEntry(entry: Omit<MilkDiaryEntry, 'id'>): MilkDiaryEntry {
  const entries = getStoredMilkDiary();
  const newEntry: MilkDiaryEntry = {
    ...entry,
    id: `milk_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
  };
  const updated = [newEntry, ...entries];
  localStorage.setItem(getKey(BASE_KEYS.MILK_DIARY), JSON.stringify(updated));

  persistRecordForActiveUser('savedRecords', newEntry.id, newEntry, 'set');

  return newEntry;
}

export function deleteMilkDiaryEntry(id: string): void {
  const entries = getStoredMilkDiary();
  const target = entries.find((e) => e.id === id);
  if (target) {
    moveToRecycleBin({
      originalCollection: 'savedRecords',
      originalDocumentId: target.id,
      originalSubType: 'milk_diary',
      recordName: `${target.bsDate || target.date} (${target.totalLtr} L)`,
      recordType: 'Milk Diary',
      originalModule: 'Dudh Hisab',
      originalData: target,
    });
  }
  const updated = entries.filter((e) => e.id !== id);
  localStorage.setItem(getKey(BASE_KEYS.MILK_DIARY), JSON.stringify(updated));

  persistRecordForActiveUser('savedRecords', id, null, 'delete');
}

// ----------------- BYAJ (INTEREST) LEDGER STORAGE -----------------
export function getStoredByajLedger(): ByajLedgerEntry[] {
  return readJsonCached<ByajLedgerEntry[]>(getKey(BASE_KEYS.BYAJ_LEDGER), []);
}

function collectByajEntryPhotos(entry: {
  photoUrl?: string;
  attachments?: string[];
}): string[] {
  const merged = [
    ...(entry.photoUrl ? [entry.photoUrl] : []),
    ...(Array.isArray(entry.attachments) ? entry.attachments : []),
  ].filter((src): src is string => typeof src === 'string' && src.trim().length > 0);
  return Array.from(new Set(merged));
}

function buildByajEditChanges(
  prev: ByajLedgerEntry,
  next: Omit<ByajLedgerEntry, 'id' | 'createdAt' | 'updatedAt'>
): ByajEditChange[] {
  const changes: ByajEditChange[] = [];

  const prevName = (prev.borrowerName || '').trim();
  const nextName = (next.borrowerName || '').trim();
  if (prevName !== nextName) {
    changes.push({ field: 'borrowerName', oldValue: prevName, newValue: nextName });
  }

  const prevPhone = (prev.phone || '').trim();
  const nextPhone = (next.phone || '').trim();
  if (prevPhone !== nextPhone) {
    changes.push({ field: 'phone', oldValue: prevPhone, newValue: nextPhone });
  }

  const prevPrincipal = Number(prev.principal || 0);
  const nextPrincipal = Number(next.principal || 0);
  if (prevPrincipal !== nextPrincipal) {
    changes.push({
      field: 'principal',
      oldValue: String(prevPrincipal),
      newValue: String(nextPrincipal),
    });
  }

  const prevRate = Number(prev.monthlyRate || 0);
  const nextRate = Number(next.monthlyRate || 0);
  if (prevRate !== nextRate) {
    changes.push({
      field: 'monthlyRate',
      oldValue: String(prevRate),
      newValue: String(nextRate),
    });
  }

  const prevDate = (prev.startDate || '').trim();
  const nextDate = (next.startDate || '').trim();
  if (prevDate !== nextDate) {
    changes.push({ field: 'startDate', oldValue: prevDate, newValue: nextDate });
  }

  const prevNote = (prev.note || '').trim();
  const nextNote = (next.note || '').trim();
  if (prevNote !== nextNote) {
    changes.push({ field: 'note', oldValue: prevNote, newValue: nextNote });
  }

  const prevPhotos = collectByajEntryPhotos(prev);
  const nextPhotos = collectByajEntryPhotos(next);
  const photosChanged =
    prevPhotos.length !== nextPhotos.length ||
    prevPhotos.some((src, idx) => src !== nextPhotos[idx]);
  if (photosChanged) {
    changes.push({
      field: 'photos',
      oldValue: String(prevPhotos.length),
      newValue: String(nextPhotos.length),
    });
  }

  const prevSettled = Boolean(prev.isSettled);
  const nextSettled = Boolean(next.isSettled);
  if (prevSettled !== nextSettled) {
    changes.push({
      field: 'isSettled',
      oldValue: prevSettled ? 'settled' : 'active',
      newValue: nextSettled ? 'settled' : 'active',
    });
  }

  return changes;
}

export function saveByajLedgerEntry(
  entry: Omit<ByajLedgerEntry, 'id' | 'createdAt' | 'updatedAt'>,
  id?: string
): ByajLedgerEntry {
  const entries = getStoredByajLedger();
  const now = Date.now();
  const nowDate = new Date(now);
  const autoAddDaily = true;
  const autoAddTime = DEFAULT_BYAJ_AUTO_TIME;
  let updatedEntry: ByajLedgerEntry;

  if (id) {
    const existing = entries.find((e) => e.id === id);
    if (existing) {
      // Saved Byaj accounts are immutable after creation: only new photos may be appended.
      const existingPhotos = [
        ...(existing.photoUrl ? [existing.photoUrl] : []),
        ...(Array.isArray(existing.attachments) ? existing.attachments : []),
      ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
      const incomingPhotos = [
        ...(entry.photoUrl ? [entry.photoUrl] : []),
        ...(Array.isArray(entry.attachments) ? entry.attachments : []),
      ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
      const mergedPhotos = Array.from(new Set([...existingPhotos, ...incomingPhotos]));
      const prevHistory: ByajEditLog[] = Array.isArray(existing.editHistory)
        ? existing.editHistory
        : [];
      const photoAdded = mergedPhotos.length > existingPhotos.length;
      const nextHistory: ByajEditLog[] = photoAdded
        ? [
            {
              id: `edit_${now}_${Math.random().toString(36).substr(2, 4)}`,
              editedAt: now,
              changes: [
                {
                  field: 'photos',
                  oldValue: String(existingPhotos.length),
                  newValue: String(mergedPhotos.length),
                },
              ],
            },
            ...prevHistory,
          ]
        : prevHistory;

      updatedEntry = {
        ...existing,
        photoUrl: mergedPhotos[0] || undefined,
        attachments: mergedPhotos.length > 0 ? mergedPhotos : undefined,
        ...(nextHistory.length > 0 ? { editHistory: nextHistory } : {}),
        updatedAt: now,
      };
      const updated = entries.map((e) => (e.id === id ? updatedEntry : e));
      localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));
      persistRecordForActiveUser('savedRecords', updatedEntry.id, updatedEntry, 'set');
      return updatedEntry;
    }

    const draft: ByajLedgerEntry = {
      ...entry,
      autoAddDaily,
      autoAddTime,
      pausedAtDate: undefined,
      id,
      createdAt: now,
      updatedAt: now,
    };
    const m = calculateByajEntryMetrics(draft, nowDate);
    updatedEntry = {
      ...draft,
      lastAutoAccrualDate: m.cutoffIso,
      autoAccruedDays: m.totalDays,
      autoAccruedInterest: m.totalAccruedInterest,
    };
    const updated = [updatedEntry, ...entries];
    localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));
  } else {
    const draft: ByajLedgerEntry = {
      ...entry,
      autoAddDaily,
      autoAddTime,
      pausedAtDate: undefined,
      id: `byaj_${now}_${Math.random().toString(36).substr(2, 5)}`,
      createdAt: now,
      updatedAt: now,
    };
    const m = calculateByajEntryMetrics(draft, nowDate);
    updatedEntry = {
      ...draft,
      lastAutoAccrualDate: m.cutoffIso,
      autoAccruedDays: m.totalDays,
      autoAccruedInterest: m.totalAccruedInterest,
    };
    const updated = [updatedEntry, ...entries];
    localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));
  }

  persistRecordForActiveUser('savedRecords', updatedEntry.id, updatedEntry, 'set');

  emitUnifiedNotification({
    title: 'New Hisab Saved',
    message: `${updatedEntry.borrowerName || 'Borrower'} Byaj account saved (Principal: रु ${Number(updatedEntry.principal || 0).toLocaleString()}).`,
    type: 'hisab_saved',
    relatedModule: 'byaj',
    relatedRecordId: updatedEntry.id,
    dedupKey: `byaj_save_${updatedEntry.id}`,
    dedupWindowMs: 10_000,
    triggerOsPush: false,
    triggerAlertCue: false,
  });

  return updatedEntry;
}

export function addByajPhotos(
  entryId: string,
  newPhotos: string[]
): ByajLedgerEntry | null {
  const cleanIncoming = (Array.isArray(newPhotos) ? newPhotos : []).filter(
    (src): src is string => typeof src === 'string' && src.trim().length > 0
  );
  if (cleanIncoming.length === 0) return null;

  const entries = getStoredByajLedger();
  const existing = entries.find((e) => e.id === entryId);
  if (!existing) return null;

  const existingPhotos = Array.from(
    new Set(
      [
        ...(existing.photoUrl ? [existing.photoUrl] : []),
        ...(Array.isArray(existing.attachments) ? existing.attachments : []),
      ].filter((src): src is string => typeof src === 'string' && src.trim().length > 0)
    )
  );
  const mergedPhotos = Array.from(new Set([...existingPhotos, ...cleanIncoming]));
  if (mergedPhotos.length === existingPhotos.length) {
    return existing;
  }

  const now = Date.now();
  const prevHistory: ByajEditLog[] = Array.isArray(existing.editHistory)
    ? existing.editHistory
    : [];
  const nextHistory: ByajEditLog[] = [
    {
      id: `edit_${now}_${Math.random().toString(36).substr(2, 4)}`,
      editedAt: now,
      changes: [
        {
          field: 'photos',
          oldValue: String(existingPhotos.length),
          newValue: String(mergedPhotos.length),
        },
      ],
    },
    ...prevHistory,
  ];

  const updatedEntry: ByajLedgerEntry = {
    ...existing,
    photoUrl: mergedPhotos[0] || undefined,
    attachments: mergedPhotos,
    editHistory: nextHistory,
    updatedAt: now,
  };

  const updated = entries.map((e) => (e.id === entryId ? updatedEntry : e));
  localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));
  persistRecordForActiveUser('savedRecords', updatedEntry.id, updatedEntry, 'set');
  return updatedEntry;
}

export function deleteByajLedgerEntry(id: string): void {
  const entries = getStoredByajLedger();
  const target = entries.find((e) => e.id === id);
  if (target) {
    moveToRecycleBin({
      originalCollection: 'savedRecords',
      originalDocumentId: target.id,
      originalSubType: 'byaj_ledger',
      recordName: target.borrowerName || 'Byaj Account',
      recordType: 'Byaj Account',
      originalModule: 'Byaj Ledger',
      originalData: target,
    });
  }
  const updated = entries.filter((e) => e.id !== id);
  localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));

  persistRecordForActiveUser('savedRecords', id, null, 'delete');
}

export function addByajPayment(
  entryId: string,
  amount: number,
  type: 'interest' | 'principal',
  note?: string,
  extra?: {
    date?: string;
    direction?: 'received' | 'made';
    method?: 'cash' | 'bank' | 'esewa' | 'khalti' | 'qr';
    billPhoto?: string;
    returnDate?: string;
    interestRate?: number;
  }
): ByajLedgerEntry | null {
  const entries = getStoredByajLedger();
  const target = entries.find((e) => e.id === entryId);
  if (!target) return null;

  const payment: ByajPayment = {
    id: `pay_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
    date: extra?.date || formatDateToBS(new Date(), 'ne'),
    amount,
    type,
    note: note || (type === 'interest' ? 'ब्याज भुक्तानी' : 'साँवा भुक्तानी'),
    direction: extra?.direction || 'received',
    method: extra?.method || 'cash',
    billPhoto: extra?.billPhoto,
    returnDate: extra?.returnDate,
    interestRate: extra?.interestRate,
  };

  const updatedPayments = [...(target.payments || []), payment];
  const updatedEntry: ByajLedgerEntry = {
    ...target,
    payments: updatedPayments,
    updatedAt: Date.now(),
  };

  const updated = entries.map((e) => (e.id === entryId ? updatedEntry : e));
  localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));

  persistRecordForActiveUser('savedRecords', updatedEntry.id, updatedEntry, 'set');

  emitUnifiedNotification({
    title: 'Hisab Updated',
    message: `Byaj payment रु ${Number(amount || 0).toLocaleString()} recorded for ${updatedEntry.borrowerName || 'Borrower'}.`,
    type: 'hisab_updated',
    relatedModule: 'byaj',
    relatedRecordId: updatedEntry.id,
    dedupKey: `byaj_pay_${payment.id}`,
    dedupWindowMs: 10_000,
    triggerOsPush: false,
    triggerAlertCue: false,
  });

  return updatedEntry;
}

export function toggleByajSettled(entryId: string): ByajLedgerEntry | null {
  const entries = getStoredByajLedger();
  const target = entries.find((e) => e.id === entryId);
  if (!target) return null;

  const nowDate = new Date();
  const nowMs = nowDate.getTime();
  const nextSettled = !target.isSettled;
  const currentMetrics = calculateByajEntryMetrics(target, nowDate);
  const prevHistory: ByajEditLog[] = Array.isArray(target.editHistory) ? target.editHistory : [];
  const statusLog: ByajEditLog = {
    id: `edit_${nowMs}_${Math.random().toString(36).substr(2, 4)}`,
    editedAt: nowMs,
    changes: [
      {
        field: 'isSettled',
        oldValue: target.isSettled ? 'settled' : 'active',
        newValue: nextSettled ? 'settled' : 'active',
      },
    ],
  };

  const updatedEntry: ByajLedgerEntry = {
    ...target,
    editHistory: [statusLog, ...prevHistory],
    isSettled: nextSettled,
    settledDate: nextSettled ? currentMetrics.cutoffIso || getLocalTodayIso(nowDate) : undefined,
    autoAccruedDays: currentMetrics.totalDays,
    autoAccruedInterest: currentMetrics.totalAccruedInterest,
    updatedAt: nowMs,
  };

  const updated = entries.map((e) => (e.id === entryId ? updatedEntry : e));
  localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));

  persistRecordForActiveUser('savedRecords', updatedEntry.id, updatedEntry, 'set');

  return updatedEntry;
}

export function toggleByajAutoAdd(
  entryId: string,
  enabled: boolean,
  now: Date = new Date()
): ByajLedgerEntry | null {
  const entries = getStoredByajLedger();
  const target = entries.find((e) => e.id === entryId);
  if (!target) return null;

  const scheduledTime = normalizeByajAutoTime(target.autoAddTime || DEFAULT_BYAJ_AUTO_TIME);
  const currentMetrics = calculateByajEntryMetrics(target, now);
  const draft: ByajLedgerEntry = {
    ...target,
    autoAddDaily: enabled,
    autoAddTime: scheduledTime,
    pausedAtDate: enabled ? undefined : currentMetrics.cutoffIso,
    updatedAt: now.getTime(),
  };
  const nextMetrics = calculateByajEntryMetrics(draft, now);
  const updatedEntry: ByajLedgerEntry = {
    ...draft,
    lastAutoAccrualDate: nextMetrics.cutoffIso,
    autoAccruedDays: nextMetrics.totalDays,
    autoAccruedInterest: nextMetrics.totalAccruedInterest,
  };

  const updated = entries.map((e) => (e.id === entryId ? updatedEntry : e));
  localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));
  persistRecordForActiveUser('savedRecords', updatedEntry.id, updatedEntry, 'set');
  return updatedEntry;
}

export function updateByajAutoAddTime(
  entryId: string,
  timeHHMM: string,
  now: Date = new Date()
): ByajLedgerEntry | null {
  const entries = getStoredByajLedger();
  const target = entries.find((e) => e.id === entryId);
  if (!target) return null;

  const normalizedTime = normalizeByajAutoTime(timeHHMM);
  const draft: ByajLedgerEntry = {
    ...target,
    autoAddTime: normalizedTime,
    updatedAt: now.getTime(),
  };
  const metrics = calculateByajEntryMetrics(draft, now);
  const updatedEntry: ByajLedgerEntry = {
    ...draft,
    lastAutoAccrualDate: metrics.cutoffIso,
    autoAccruedDays: metrics.totalDays,
    autoAccruedInterest: metrics.totalAccruedInterest,
  };

  const updated = entries.map((e) => (e.id === entryId ? updatedEntry : e));
  localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));
  persistRecordForActiveUser('savedRecords', updatedEntry.id, updatedEntry, 'set');
  return updatedEntry;
}

let isRunningByajAutoAdd = false;

/**
 * Runs automatic daily 12:01 AM (00:01) interest accrual across all active
 * non-settled Byaj ledger entries for the active profile.
 * Works 100% offline (localStorage + offlineRoomDb) and queues/syncs to Firebase when online.
 * Idempotent: only persists entries when their accrual cutoff date or accrued amount changes.
 */
export function runScheduledByajAutoAdd(now: Date = new Date()): {
  updatedCount: number;
  updatedIds: string[];
} {
  if (typeof window === 'undefined' || isRunningByajAutoAdd) {
    return { updatedCount: 0, updatedIds: [] };
  }
  isRunningByajAutoAdd = true;
  try {
    const entries = getStoredByajLedger();
    if (entries.length === 0) {
      return { updatedCount: 0, updatedIds: [] };
    }

    const updatedIds: string[] = [];
    const changedEntries: ByajLedgerEntry[] = [];
    const nextList = entries.map((entry) => {
      if (entry.isSettled) {
        return entry;
      }
      const scheduledTime = DEFAULT_BYAJ_AUTO_TIME;
      const cutoffIso = computeByajCutoffIso(scheduledTime, now);
      const metrics = calculateByajEntryMetrics(
        { ...entry, autoAddDaily: true, autoAddTime: scheduledTime, pausedAtDate: undefined },
        now
      );

      const alreadySynced =
        entry.autoAddDaily === true &&
        !entry.pausedAtDate &&
        entry.lastAutoAccrualDate === cutoffIso &&
        entry.autoAccruedDays === metrics.totalDays &&
        entry.autoAccruedInterest === metrics.totalAccruedInterest &&
        entry.autoAddTime === scheduledTime;

      if (alreadySynced) {
        return entry;
      }

      const nextEntry: ByajLedgerEntry = {
        ...entry,
        autoAddDaily: true,
        autoAddTime: scheduledTime,
        pausedAtDate: undefined,
        lastAutoAccrualDate: cutoffIso,
        autoAccruedDays: metrics.totalDays,
        autoAccruedInterest: metrics.totalAccruedInterest,
        updatedAt: now.getTime(),
      };
      updatedIds.push(entry.id);
      changedEntries.push(nextEntry);
      return nextEntry;
    });

    if (changedEntries.length > 0) {
      localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(nextList));
      changedEntries.forEach((changed) => {
        persistRecordForActiveUser('savedRecords', changed.id, changed, 'set');
      });
      syncEngine.notifyDataUpdate('byaj');
    }

    return {
      updatedCount: changedEntries.length,
      updatedIds,
    };
  } finally {
    isRunningByajAutoAdd = false;
  }
}

export function deleteByajPayment(entryId: string, paymentId: string): ByajLedgerEntry | null {
  const entries = getStoredByajLedger();
  const target = entries.find((e) => e.id === entryId);
  if (!target) return null;

  const targetPayment = (target.payments || []).find((p) => p.id === paymentId);
  if (targetPayment) {
    moveToRecycleBin({
      originalCollection: 'savedRecords',
      originalDocumentId: `${entryId}__${paymentId}`,
      originalSubType: 'byaj_payment',
      recordName: `${target.borrowerName} - ${targetPayment.amount}`,
      recordType: 'Byaj Payment',
      originalModule: 'Byaj Ledger',
      originalData: {
        parentEntryId: entryId,
        payment: targetPayment,
        parentSnapshot: target,
      },
    });
  }

  const updatedEntry: ByajLedgerEntry = {
    ...target,
    payments: (target.payments || []).filter((p) => p.id !== paymentId),
    updatedAt: Date.now(),
  };

  const updated = entries.map((e) => (e.id === entryId ? updatedEntry : e));
  localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(updated));

  persistRecordForActiveUser('savedRecords', updatedEntry.id, updatedEntry, 'set');

  return updatedEntry;
}

// ----------------- BACKUP & RESTORE -----------------
export function exportAppData(): string {
  const data = {
    version: '2.0',
    exportDate: new Date().toISOString(),
    account: authManager.getCurrentUser(),
    pinned: getStoredPinnedTools(),
    history: getStoredHistory(),
    notes: getStoredNotes(),
    customers: getStoredCustomers(),
    milkDiary: getStoredMilkDiary(),
    byajLedger: getStoredByajLedger(),
    language: getStoredLanguage(),
    currency: getStoredCurrency(),
  };
  return JSON.stringify(data, null, 2);
}

export function importAppData(jsonString: string): boolean {
  try {
    const data = JSON.parse(jsonString);
    const activeUser = authManager.getCurrentUser();
    const uid = activeUser?.uid || '';
    const canFilterUid = Boolean(uid && !uid.startsWith('guest_'));

    const filterList = <T extends { id?: string; updatedAt?: number; timestamp?: number }>(
      arr: any,
      cloudModule: string,
      subType?: string
    ): T[] => {
      if (!Array.isArray(arr)) return [];
      return arr.filter((item: any) => {
        if (!item || !item.id) return true;
        const id = String(item.id);
        const ts = Number(item.updatedAt || item.timestamp || 0);
        if (canFilterUid) {
          if (item.ownerUid && item.ownerUid !== uid) return false;
          if (
            offlineRoomDb.hasTombstone(uid, cloudModule, id) ||
            isPermanentlyDeletedTombstone(uid, cloudModule, id) ||
            (subType ? isPermanentlyDeletedTombstone(uid, subType, id) : false)
          ) {
            return false;
          }
          if (
            isRecordActiveInRecycleBin(uid, cloudModule, id, ts) ||
            (subType ? isRecordActiveInRecycleBin(uid, subType, id, ts) : false)
          ) {
            return false;
          }
        }
        return true;
      });
    };

    if (data.pinned) setStoredPinnedTools(data.pinned);
    if (Array.isArray(data.history)) {
      const safeHistory = filterList(data.history, 'history');
      localStorage.setItem(getKey(BASE_KEYS.HISTORY), JSON.stringify(safeHistory));
    }
    if (Array.isArray(data.notes)) {
      const safeNotes = filterList(data.notes, 'notes');
      localStorage.setItem(getKey(BASE_KEYS.NOTES), JSON.stringify(safeNotes));
      safeNotes.forEach((n: any) => n?.id && persistRecordForActiveUser('notes', n.id, n, 'set'));
    }
    if (Array.isArray(data.customers)) {
      const safeCustomers = filterList(data.customers, 'savedRecords', 'customer');
      localStorage.setItem(getKey(BASE_KEYS.CUSTOMERS), JSON.stringify(safeCustomers));
      safeCustomers.forEach((c: any) => c?.id && persistRecordForActiveUser('savedRecords', c.id, c, 'set'));
    }
    if (Array.isArray(data.milkDiary)) {
      const safeDiary = filterList(data.milkDiary, 'savedRecords', 'milk_diary');
      localStorage.setItem(getKey(BASE_KEYS.MILK_DIARY), JSON.stringify(safeDiary));
      safeDiary.forEach((m: any) => m?.id && persistRecordForActiveUser('savedRecords', m.id, m, 'set'));
    }
    if (Array.isArray(data.byajLedger)) {
      const safeByaj = filterList(data.byajLedger, 'savedRecords', 'byaj_ledger');
      localStorage.setItem(getKey(BASE_KEYS.BYAJ_LEDGER), JSON.stringify(safeByaj));
      safeByaj.forEach((b: any) => b?.id && persistRecordForActiveUser('savedRecords', b.id, b, 'set'));
    }
    if (data.language) setStoredLanguage(data.language);
    if (data.currency) setStoredCurrency(data.currency);
    return true;
  } catch {
    return false;
  }
}
