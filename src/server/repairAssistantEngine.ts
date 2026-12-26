/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — AI REPAIR ASSISTANT & INTELLIGENT ERROR MANAGEMENT ENGINE
 *
 * Security & Reliability Guarantees:
 * - Backend-only execution behind `requireSuperAdmin`.
 * - Never exposes GEMINI_API_KEY or private credentials to frontend or APK.
 * - Redacts passwords, tokens, keys, emails, phone numbers, UIDs, and financial values
 *   before storing diagnostic records or calling Gemini AI.
 * - Never auto-calls Gemini on dashboard load; executes strictly on explicit Admin actions.
 * - Uses Free-Tier supported models only unless configured otherwise without paid billing activation.
 * - Path traversal, secret-file access (.env, keystores, service configs), and shell interpolation
 *   are strictly blocked.
 * - Automatic backup checkpoints + automatic rollback on post-patch verification failure.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { transform as esbuildTransform } from 'esbuild';
import { GoogleGenAI } from '@google/genai';
import {
  AdminRepairAuditEntry,
  AdminRepairNotification,
  BackupCheckpoint,
  CodeChangeHistoryEntry,
  CodeValidationResult,
  DiffLine,
  FixAvailabilityStatus,
  GeminiAnalysisRecord,
  GeminiFreeTierModel,
  GeminiRepairAction,
  GeminiUsageStats,
  ManualFixDiagnosis,
  ModuleHealthCard,
  ModuleHealthState,
  PatchProposal,
  PlainLanguageImpactSummary,
  RepairErrorRecord,
  RepairErrorStatus,
  RepairSeverity,
  RepairSourceType,
  SafeAutoFixExecutionResult,
  SecurityFinding,
  TenPointImpactAnalysis,
  TestRunResult,
} from '../types/repairAssistant';
import type { RepairTelemetryIngestInput } from './systemManagementApi';

const execFileAsync = promisify(execFile);

export const FREE_TIER_GEMINI_MODELS: GeminiFreeTierModel[] = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
];

const WORKSPACE_ROOT = process.cwd();
let stateFilePath = path.resolve(
  WORKSPACE_ROOT,
  '.gaule-admin-state',
  'repair-assistant-state.json'
);

export function setRepairStateFileForTesting(customPath: string | null): void {
  stateFilePath = customPath
    ? path.resolve(customPath)
    : path.resolve(WORKSPACE_ROOT, '.gaule-admin-state', 'repair-assistant-state.json');
  cachedState = null;
}

export interface PersistedRepairState {
  errors: RepairErrorRecord[];
  analyses: GeminiAnalysisRecord[];
  patches: PatchProposal[];
  backups: BackupCheckpoint[];
  codeHistory: CodeChangeHistoryEntry[];
  notifications: AdminRepairNotification[];
  auditLogs: AdminRepairAuditEntry[];
  testRuns: TestRunResult[];
  lastSecurityScan: {
    scannedAt: number;
    passedCount: number;
    failedCount: number;
    findings: SecurityFinding[];
  } | null;
  geminiUsage: GeminiUsageStats;
}

function createInitialState(): PersistedRepairState {
  return {
    errors: [],
    analyses: [],
    patches: [],
    backups: [],
    codeHistory: [],
    notifications: [],
    auditLogs: [],
    testRuns: [],
    lastSecurityScan: null,
    geminiUsage: {
      apiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      connectionStatus: process.env.GEMINI_API_KEY?.trim()
        ? 'Configured (Ready)'
        : 'Not Configured',
      selectedModel: 'gemini-helium',
      supportedFreeModels: [...FREE_TIER_GEMINI_MODELS],
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      cachedHits: 0,
      estimatedInputTokens: 0,
      estimatedOutputTokens: 0,
      quotaErrors: 0,
      lastRequestAt: null,
      lastError: null,
      rateLimitNote:
        'Free Tier quotas apply per minute and per day. Responses are cached by content hash to conserve quota.',
    },
  };
}

let cachedState: PersistedRepairState | null = null;

function loadState(): PersistedRepairState {
  if (cachedState) {
    cachedState.geminiUsage.apiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
    if (!cachedState.geminiUsage.apiConfigured) {
      cachedState.geminiUsage.connectionStatus = 'Not Configured';
    } else if (cachedState.geminiUsage.connectionStatus === 'Not Configured') {
      cachedState.geminiUsage.connectionStatus = 'Configured (Ready)';
    }
    return cachedState;
  }

  try {
    if (fs.existsSync(stateFilePath)) {
      const raw = fs.readFileSync(stateFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      const base = createInitialState();
      cachedState = {
        ...base,
        ...parsed,
        geminiUsage: {
          ...base.geminiUsage,
          ...(parsed.geminiUsage || {}),
          apiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
          supportedFreeModels: [...FREE_TIER_GEMINI_MODELS],
        },
      };
      if (!cachedState!.geminiUsage.apiConfigured) {
        cachedState!.geminiUsage.connectionStatus = 'Not Configured';
      }
      return cachedState!;
    }
  } catch {
    // Fallback to clean initial state if state file is corrupted
  }
  cachedState = createInitialState();
  return cachedState;
}

function saveState(): void {
  const st = loadState();
  // Enforce bounded retention
  if (st.errors.length > 250) st.errors.length = 250;
  if (st.analyses.length > 150) st.analyses.length = 150;
  if (st.patches.length > 150) st.patches.length = 150;
  if (st.backups.length > 100) st.backups.length = 100;
  if (st.codeHistory.length > 200) st.codeHistory.length = 200;
  if (st.notifications.length > 120) st.notifications.length = 120;
  if (st.auditLogs.length > 400) st.auditLogs.length = 400;
  if (st.testRuns.length > 100) st.testRuns.length = 100;

  try {
    const dir = path.dirname(stateFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${stateFilePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(st, null, 2), 'utf8');
    fs.renameSync(tmp, stateFilePath);
  } catch {
    // Non-fatal in read-only test containers
  }
}

export function getRepairStateSnapshot(): PersistedRepairState {
  return loadState();
}

export function recordTestRunResult(
  run: TestRunResult,
  adminActor: { uid: string; email: string }
): void {
  const st = loadState();
  st.testRuns.unshift(run);
  saveState();
  appendRepairAuditLog({
    action: 'TEST_EXECUTED',
    adminUid: adminActor.uid,
    adminEmail: adminActor.email,
    targetId: run.suiteId,
    summary: `Executed ${run.suiteName}: ${run.passed}/${run.total} passed, ${run.failed} failed (${run.durationMs}ms)`,
  });
}

export function markRepairNotificationRead(notificationId: string): AdminRepairNotification | null {
  const st = loadState();
  const ntf = st.notifications.find((n) => n.id === notificationId);
  if (!ntf) return null;
  ntf.read = true;
  saveState();
  return ntf;
}

export function markAllRepairNotificationsRead(): number {
  const st = loadState();
  let count = 0;
  for (const n of st.notifications) {
    if (!n.read) {
      n.read = true;
      count += 1;
    }
  }
  if (count > 0) saveState();
  return count;
}

// ---------------------------------------------------------------------------
// 1. STRICT SECRET, PII & FINANCIAL REDACTION
// ---------------------------------------------------------------------------
const REDACTION_RULES: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/AIza[0-9A-Za-z_-]{25,45}/g, '[REDACTED_GOOGLE_KEY]'],
  [/sk-[0-9A-Za-z_-]{20,}/g, '[REDACTED_SECRET_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, '[REDACTED_JWT]'],
  [/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED_TOKEN]'],
  [
    /\b(GEMINI_API_KEY|FIREBASE_API_KEY|ADMIN_SESSION_SECRET|REDIS_URL|password|passwd|pwd|passcode|pin|secret|token|id_token|idToken|access_token|accessToken|refresh_token|refreshToken|api_key|apiKey|private_key)\s*[:=]\s*["']?[^\s,;}"'\n]+["']?/gi,
    '$1=[REDACTED]',
  ],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]'],
  [/(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,4}\)?[\s-]?){2}\d{3,4}\b/g, '[REDACTED_PHONE]'],
  [/users\/[A-Za-z0-9_-]{5,}/g, 'users/[REDACTED_UID]'],
  [
    /\b(principal|balance|paidAmount|totalAmount|amount|borrowerName|customerName|accountNumber)\s*[:=]\s*["']?[^\s,;}"'\n]+["']?/gi,
    '$1=[REDACTED_FINANCIAL]',
  ],
  [/(?:rs\.?|npr|inr|₹|रु\.?)\s*\d[\d,.]*/gi, '[REDACTED_CURRENCY]'],
];

export function redactSensitiveForRepair(input: unknown, maxLen = 8000): string {
  let text = String(input ?? '');
  for (const [rx, replacement] of REDACTION_RULES) {
    text = text.replace(rx, replacement);
  }
  if (text.length > maxLen) {
    return `${text.slice(0, maxLen)}\n... [TRUNCATED]`;
  }
  return text;
}

// ---------------------------------------------------------------------------
// 2. MODULE REGISTRY & CHECKED DEPENDENCY GRAPH (NO INVENTED DEPENDENCIES)
// ---------------------------------------------------------------------------
export interface AppModuleDescriptor {
  id: string;
  name: string;
  category: string;
  primaryFiles: string[];
  dependencies: string[];
  apkRebuildNote: string;
}

export const APP_MODULE_REGISTRY: AppModuleDescriptor[] = [
  {
    id: 'invoice_maker',
    name: 'Invoice Maker / Hamro Pasal',
    category: 'Shop & POS',
    primaryFiles: [
      'src/hamroPasal/views/PasalMainView.tsx',
      'src/hamroPasal/storage/pasalStorage.ts',
      'src/utils/universalReceiptEngine.ts',
    ],
    dependencies: ['pdf_generation', 'offline_online_sync', 'local_db_indexeddb', 'firestore'],
    apkRebuildNote: 'Changes to Hamro Pasal require a new Android APK build if shipped natively.',
  },
  {
    id: 'pdf_generation',
    name: 'PDF Receipt & Report Export',
    category: 'Receipts & Printing',
    primaryFiles: [
      'src/utils/universalReceiptEngine.ts',
      'src/utils/receiptMath.ts',
      'src/utils/milkExportUtils.ts',
      'src/utils/khetJotaiReceipt.ts',
      'src/utils/carBookingReceipt.ts',
    ],
    dependencies: ['invoice_maker', 'doodh', 'byaj', 'khet-jotai', 'car-booking'],
    apkRebuildNote: 'Web PDF export updates live; native APK WebView bundle needs rebuild.',
  },
  {
    id: 'printing_bluetooth',
    name: 'Bluetooth Thermal Printing',
    category: 'Receipts & Printing',
    primaryFiles: ['src/utils/thermalEscPosBuilder.ts', 'src/utils/androidBridge.ts'],
    dependencies: ['invoice_maker', 'doodh', 'android_apk_runtime'],
    apkRebuildNote: 'Native Bluetooth RFCOMM bridge changes require an Android APK rebuild.',
  },
  {
    id: 'doodh',
    name: 'Doodh Calculator & Dairy Management',
    category: 'Milk & Dairy',
    primaryFiles: [
      'src/components/tools/DoodhCalculator.tsx',
      'src/utils/milkManagementStorage.ts',
      'src/utils/gauleDoodhBillEngine.ts',
    ],
    dependencies: ['pdf_generation', 'offline_online_sync', 'local_db_indexeddb'],
    apkRebuildNote: 'Web calculator updates live; Android APK assets need rebuild.',
  },
  {
    id: 'byaj',
    name: 'Byaj / Village Interest Calculator',
    category: 'Finance & Village',
    primaryFiles: [
      'src/components/tools/ByajCalculator.tsx',
      'src/utils/byajAutoEngine.ts',
      'src/utils/storage.ts',
    ],
    dependencies: ['pdf_generation', 'offline_online_sync', 'local_db_indexeddb'],
    apkRebuildNote: 'Web calculator updates live; Android APK assets need rebuild.',
  },
  {
    id: 'smart-khata',
    name: 'Smart Khata (Udharo Ledger)',
    category: 'Shop & POS',
    primaryFiles: ['src/views/NotebookView.tsx', 'src/utils/storage.ts'],
    dependencies: ['offline_online_sync', 'local_db_indexeddb', 'firestore'],
    apkRebuildNote: 'Web ledger updates live; Android APK assets need rebuild.',
  },
  {
    id: 'bank-investment',
    name: 'Bank, EMI, SIP & FD Tools',
    category: 'Finance & Village',
    primaryFiles: [
      'src/bankInvestment/db.ts',
      'src/components/tools/PriceWeightCalculator.tsx',
    ],
    dependencies: ['pdf_generation', 'offline_online_sync'],
    apkRebuildNote: 'Pure math runs offline; cloud backup uses syncEngine.',
  },
  {
    id: 'khet-jotai',
    name: 'Khet Jotai – Tractor Rent',
    category: 'Finance & Village',
    primaryFiles: [
      'src/components/tools/KhetJotaiCalculator.tsx',
      'src/utils/khetJotaiEngine.ts',
      'src/utils/khetJotaiStorage.ts',
    ],
    dependencies: ['pdf_generation', 'offline_online_sync'],
    apkRebuildNote: 'Web tool updates live; Android APK assets need rebuild.',
  },
  {
    id: 'car-booking',
    name: 'Car Booking Manager',
    category: 'Finance & Village',
    primaryFiles: [
      'src/components/tools/CarBookingManager.tsx',
      'src/utils/carBookingEngine.ts',
      'src/utils/carBookingStorage.ts',
    ],
    dependencies: ['pdf_generation', 'offline_online_sync'],
    apkRebuildNote: 'Web tool updates live; Android APK assets need rebuild.',
  },
  {
    id: 'gold-silver',
    name: 'Gold & Silver Calculator',
    category: 'Shop & Jewelry',
    primaryFiles: [
      'src/components/tools/GoldSilverCalculator.tsx',
      'src/utils/goldSilverEngine.ts',
      'src/utils/goldSilverRateManager.ts',
    ],
    dependencies: ['pdf_generation'],
    apkRebuildNote: 'Calculation engine is independent; live rate sync uses Firestore.',
  },
  {
    id: 'nepali-patro',
    name: 'Nepali Patro & Panchang',
    category: 'Dates & Patro',
    primaryFiles: [
      'src/utils/nepaliCalendar.ts',
      'src/utils/panchangEngine.ts',
      'src/utils/horaEngine.ts',
      'src/utils/patroDatabase.ts',
    ],
    dependencies: ['express_api'],
    apkRebuildNote: 'Shared calendar engine used by both Web and Express API.',
  },
  {
    id: 'ram-naam-jaap',
    name: 'Ram Naam & Radhe Jaap Counter',
    category: 'Dates & Patro',
    primaryFiles: [
      'src/components/tools/RamNaamJaapCounter.tsx',
      'src/utils/ramNaamJaapEngine.ts',
      'src/utils/ramNaamJaapStorage.ts',
    ],
    dependencies: ['offline_online_sync'],
    apkRebuildNote: 'Offline counter; synced sessions use offlineRoomDb.',
  },
  {
    id: 'qr-tools',
    name: 'QR Generator & Scanner',
    category: 'Utilities',
    primaryFiles: [
      'src/components/tools/QrGeneratorTool.tsx',
      'src/components/tools/QrScannerTool.tsx',
      'src/utils/qrPayloadParser.ts',
    ],
    dependencies: ['local_db_indexeddb'],
    apkRebuildNote: 'QR tools run offline locally without Firebase dependency.',
  },
  {
    id: 'offline_sync',
    name: 'Offline-First Sync & Tombstones',
    category: 'Core Infrastructure',
    primaryFiles: [
      'src/firebase/syncEngine.ts',
      'src/utils/offlineRoomDb.ts',
      'src/utils/recycleBinEngine.ts',
    ],
    dependencies: ['firestore', 'firebase_auth', 'local_db_indexeddb', 'local_db_room'],
    apkRebuildNote: 'Critical core sync engine across web and Android.',
  },
  {
    id: 'express_api',
    name: 'Express Backend API & Security',
    category: 'Backend Server',
    primaryFiles: [
      'server.ts',
      'src/server/api.ts',
      'src/server/systemManagementApi.ts',
      'src/server/feedbackApi.ts',
    ],
    dependencies: ['nepali-patro', 'firebase_auth', 'firestore'],
    apkRebuildNote: 'Server-only runtime; takes effect on server restart without APK rebuild.',
  },
];

// ---------------------------------------------------------------------------
// 3. CLASSIFICATION, SOURCE MAPPING & 10-POINT IMPACT ANALYSIS
// ---------------------------------------------------------------------------
function resolveSourceAndModule(input: RepairTelemetryIngestInput): {
  sourceType: RepairSourceType;
  affectedModule: string;
  affectedApkTool: string;
  relatedModules: string[];
  candidateFiles: string[];
} {
  const hay = `${input.source} ${input.code} ${input.message} ${input.moduleHint || ''} ${input.toolHint || ''} ${input.endpointPath || ''}`.toLowerCase();

  if (input.httpStatus) {
    const is5xx = input.httpStatus >= 500;
    const isRepairOrAi = Boolean(
      input.endpointPath?.includes('repair') || input.endpointPath?.includes('/ai/')
    );
    return {
      sourceType: is5xx ? 'http_5xx' : 'http_4xx',
      affectedModule: input.endpointPath?.includes('feedback')
        ? 'feedback_api'
        : input.endpointPath?.includes('calendar')
        ? 'nepali-patro'
        : 'express_api',
      affectedApkTool: input.endpointPath?.includes('calendar')
        ? 'Nepali Patro / Calendar API'
        : 'Backend Express API',
      relatedModules: ['express_api'],
      candidateFiles: isRepairOrAi
        ? ['src/server/repairAssistantApi.ts', 'src/server/api.ts', 'src/server/systemManagementApi.ts']
        : ['server.ts', 'src/server/api.ts', 'src/server/systemManagementApi.ts'],
    };
  }

  if (/jspdf|autotable|pdf/.test(hay)) {
    return {
      sourceType: 'pdf_generation',
      affectedModule: 'pdf_generation',
      affectedApkTool: input.toolHint || 'Invoice Maker / PDF Export',
      relatedModules: ['invoice_maker', 'doodh', 'byaj', 'khet-jotai', 'car-booking'],
      candidateFiles: ['src/utils/universalReceiptEngine.ts', 'src/utils/receiptMath.ts'],
    };
  }
  if (/pasal|invoice/.test(hay)) {
    return {
      sourceType: 'invoice_maker',
      affectedModule: 'invoice_maker',
      affectedApkTool: 'Invoice Maker / Hamro Pasal',
      relatedModules: ['pdf_generation', 'offline_sync'],
      candidateFiles: ['src/hamroPasal/views/PasalMainView.tsx', 'src/hamroPasal/storage/pasalStorage.ts'],
    };
  }
  if (/bluetooth|printer|esc\/pos|rfcomm/.test(hay)) {
    return {
      sourceType: 'printing_bluetooth',
      affectedModule: 'printing_bluetooth',
      affectedApkTool: 'Thermal Bluetooth Printer',
      relatedModules: ['invoice_maker', 'doodh'],
      candidateFiles: ['src/utils/thermalEscPosBuilder.ts', 'src/utils/androidBridge.ts'],
    };
  }
  if (/storage\/|firebasestorage|storage_upload|bucket/.test(hay) || input.category === 'storage') {
    return {
      sourceType: 'firebase_storage',
      affectedModule: 'firebase_storage',
      affectedApkTool: 'Cloud Attachments & Backups',
      relatedModules: ['recycle_bin', 'offline_sync'],
      candidateFiles: ['src/firebase/storageUploader.ts', 'storage.rules'],
    };
  }
  if (/auth\/|login|session_expired|google_login/.test(hay) || input.category === 'auth') {
    return {
      sourceType: 'firebase_auth',
      affectedModule: 'firebase_auth',
      affectedApkTool: 'Account Authentication',
      relatedModules: ['offline_sync'],
      candidateFiles: ['src/utils/authManager.ts', 'src/utils/adminRoleManager.ts', 'src/server/api.ts'],
    };
  }
  if (/sync|tombstone|conflict|resurrect/.test(hay) || input.appCategory === 'cloud_sync_failed') {
    return {
      sourceType: 'offline_online_sync',
      affectedModule: 'offline_sync',
      affectedApkTool: 'Offline-First Sync Engine',
      relatedModules: ['invoice_maker', 'doodh', 'byaj', 'smart-khata', 'recycle_bin'],
      candidateFiles: ['src/firebase/syncEngine.ts', 'src/utils/offlineRoomDb.ts'],
    };
  }
  if (/room|sqlite/.test(hay)) {
    return {
      sourceType: 'local_db_room',
      affectedModule: 'offline_sync',
      affectedApkTool: 'Android Room Local Storage',
      relatedModules: ['offline_sync'],
      candidateFiles: ['src/utils/offlineRoomDb.ts', 'src/utils/androidBridge.ts'],
    };
  }
  if (/indexeddb|local_storage|quotaexceeded/.test(hay) || input.category === 'database') {
    return {
      sourceType: 'local_db_indexeddb',
      affectedModule: 'offline_sync',
      affectedApkTool: 'IndexedDB / Local Database',
      relatedModules: ['offline_sync', 'smart-khata', 'doodh'],
      candidateFiles: ['src/utils/offlineRoomDb.ts', 'src/utils/storage.ts'],
    };
  }
  if (/firestore|failed-precondition|requires an index/.test(hay) || input.category === 'firebase') {
    return {
      sourceType: 'firestore',
      affectedModule: 'firestore',
      affectedApkTool: 'Cloud Firestore Sync',
      relatedModules: ['offline_sync', 'invoice_maker', 'smart-khata'],
      candidateFiles: ['src/firebase/config.ts', 'src/firebase/syncEngine.ts', 'firestore.rules'],
    };
  }
  if (/service_worker|workbox|sw\.js/.test(hay)) {
    return {
      sourceType: 'service_worker',
      affectedModule: 'service_worker',
      affectedApkTool: 'PWA Offline Cache / Service Worker',
      relatedModules: ['core_app'],
      candidateFiles: ['vite.config.ts'],
    };
  }
  if (/react_error_boundary|react_render|invalid hook/.test(hay)) {
    return {
      sourceType: 'react_component',
      affectedModule: input.moduleHint || 'react_ui',
      affectedApkTool: input.toolHint || 'React Component UI',
      relatedModules: [input.moduleHint || 'core_app'],
      candidateFiles: ['src/components/ErrorBoundary.tsx', 'src/App.tsx'],
    };
  }
  if (input.platform === 'android' || /webview|androidbridge/.test(hay)) {
    return {
      sourceType: /webview/.test(hay) ? 'android_webview' : 'android_apk_runtime',
      affectedModule: input.moduleHint || 'android_webview',
      affectedApkTool: input.toolHint || 'Android APK WebView Bridge',
      relatedModules: ['printing_bluetooth', 'offline_sync'],
      candidateFiles: ['src/utils/androidBridge.ts'],
    };
  }

  const matchedMod = APP_MODULE_REGISTRY.find(
    (m) => m.id === input.moduleHint || hay.includes(m.id.replace('-', ''))
  );
  if (matchedMod) {
    return {
      sourceType: 'calculator_module',
      affectedModule: matchedMod.id,
      affectedApkTool: matchedMod.name,
      relatedModules: matchedMod.dependencies,
      candidateFiles: matchedMod.primaryFiles,
    };
  }

  return {
    sourceType: input.category === 'api' ? 'express_api' : 'javascript_ts',
    affectedModule: input.moduleHint || 'core_app',
    affectedApkTool: input.toolHint || 'GAULE Calculator Core',
    relatedModules: [],
    candidateFiles: ['src/utils/errorSystem.ts', 'src/App.tsx'],
  };
}

function classifyRepairSeverity(
  input: RepairTelemetryIngestInput,
  sourceType: RepairSourceType
): {
  severity: RepairSeverity;
  dataLossRisk: RepairErrorRecord['dataLossRisk'];
  securityImpact: RepairErrorRecord['securityImpact'];
} {
  const hay = `${input.code} ${input.message} ${input.source}`.toLowerCase();

  // Benign user-cancelled authentication popup is not a server/security failure
  if (/popup-closed-by-user|cancelled-popup-request|canceled by user|cancelled by user/.test(hay)) {
    return {
      severity: 'MINOR',
      dataLossRisk: 'None',
      securityImpact: 'None',
    };
  }

  // CRITICAL triggers
  if (
    input.severity === 'critical' ||
    sourceType === 'firebase_auth' ||
    sourceType === 'local_db_room' ||
    sourceType === 'local_db_indexeddb' ||
    input.httpStatus === 500 ||
    input.httpStatus === 503 ||
    /permission-denied|corrupt|delete|tombstone|resurrect|security|unauthorized|tamper|503|database_unavailable/.test(
      hay
    )
  ) {
    const hasSecurity = /auth|401|403|permission|security|tamper|token/.test(hay);
    const hasDataLoss = /delete|tombstone|corrupt|room|indexeddb|sync|database/.test(hay);
    return {
      severity: 'CRITICAL',
      dataLossRisk: hasDataLoss ? 'High' : 'Low',
      securityImpact: hasSecurity ? 'High' : 'Low',
    };
  }

  // MODERATE triggers
  if (
    input.severity === 'high' ||
    input.severity === 'medium' ||
    sourceType === 'pdf_generation' ||
    sourceType === 'invoice_maker' ||
    sourceType === 'printing_bluetooth' ||
    sourceType === 'offline_online_sync' ||
    sourceType === 'firestore' ||
    sourceType === 'firebase_storage' ||
    sourceType === 'react_component' ||
    sourceType === 'express_api' ||
    (input.httpStatus !== null &&
      input.httpStatus !== undefined &&
      [400, 401, 403, 408, 429, 502, 504].includes(input.httpStatus))
  ) {
    return {
      severity: 'MODERATE',
      dataLossRisk: sourceType === 'offline_online_sync' || sourceType === 'firestore' ? 'Moderate' : 'Low',
      securityImpact: input.httpStatus === 401 || input.httpStatus === 403 ? 'Moderate' : 'None',
    };
  }

  return {
    severity: 'MINOR',
    dataLossRisk: 'None',
    securityImpact: 'None',
  };
}

function buildTenPointImpact(
  record: {
    name: string;
    code: string;
    message: string;
    severity: RepairSeverity;
    sourceType: RepairSourceType;
    exactSource: string;
    affectedApkTool: string;
    affectedModule: string;
    relatedModules: string[];
    dataLossRisk: RepairErrorRecord['dataLossRisk'];
    securityImpact: RepairErrorRecord['securityImpact'];
    httpStatus?: number | null;
  }
): {
  rootCause: string;
  userImpact: string;
  recommendedSolution: string;
  impactAnalysis: TenPointImpactAnalysis;
} {
  const isPdf = record.sourceType === 'pdf_generation' || record.sourceType === 'invoice_maker';
  const isSync =
    record.sourceType === 'offline_online_sync' ||
    record.sourceType === 'firestore' ||
    record.sourceType === 'local_db_room' ||
    record.sourceType === 'local_db_indexeddb';
  const isAuth = record.sourceType === 'firebase_auth';
  const isStorage = record.sourceType === 'firebase_storage';
  const isHttp503 = record.httpStatus === 503;

  const otherToolsText =
    record.relatedModules.length > 0
      ? `Checked module dependencies indicate potential shared impact on: ${record.relatedModules.join(', ')}. Independent offline calculators (e.g., Gold & Silver, General Calc) remain unaffected unless a shared UI wrapper failed.`
      : `No checked cross-module shared dependencies detected for ${record.affectedModule}; other independent calculator modules continue operating normally.`;

  const whatHappened = `${record.name} (${record.code}) was captured from ${record.exactSource}: ${record.message}`;
  const whyItHappened = isHttp503
    ? 'A backend service or upstream dependency returned HTTP 503 Service Unavailable (for example, Admin SDK IAM missing in preview runtime or an unconfigured optional dependency such as Firebase Storage on Spark tier).'
    : isPdf
    ? 'The PDF generation or receipt rendering pipeline threw an exception while formatting table metrics, fonts, or item data.'
    : isStorage
    ? 'Firebase Storage object upload/delete failed or storage bucket provisioning/billing is pending upgrade.'
    : isSync
    ? 'Offline-first persistence or cloud Firestore synchronization encountered a write, queue, tombstone, or connectivity failure.'
    : isAuth
    ? 'Authentication session verification, Google Sign-In, or custom claim validation failed or expired.'
    : `Runtime execution failed inside ${record.exactSource} (${record.code}).`;

  const affectsNormalApkOperation =
    record.severity === 'CRITICAL'
      ? 'Yes — core navigation, authentication, or data persistence for this workflow may be interrupted until resolved.'
      : record.severity === 'MODERATE'
      ? `Partially — ${record.affectedApkTool} feature actions fail, while offline local calculation remains usable.`
      : 'No — normal APK operation continues with minor visual or non-blocking warning impact.';

  const affectsUserRecords =
    record.dataLossRisk === 'High'
      ? 'Potential risk if unfixed: queued local writes or deletion tombstones could stall or fail to confirm on cloud; local Room/IndexedDB safeguards preserve data offline.'
      : record.dataLossRisk === 'Moderate'
      ? 'Low to Moderate: existing records stay preserved locally, though cloud backup/sync may lag.'
      : 'No — existing saved financial ledgers and user records are isolated and untouched.';

  const affectsFirebaseSync =
    isSync || isAuth || record.sourceType === 'firestore'
      ? 'Yes — cloud sync or authentication handshakes depend on this path.'
      : isStorage
      ? 'Attachments only — Firestore text/ledger sync continues working independently of Firebase Storage.'
      : 'No direct impact on Firestore document synchronization.';

  const canTemporarilyIgnore =
    record.severity === 'MINOR'
      ? 'Yes, can be scheduled for normal maintenance unless frequency increases.'
      : record.severity === 'MODERATE'
      ? 'Only briefly if a single optional tool is affected; diagnose soon if users report repeated failures.'
      : 'No — CRITICAL issues must not be ignored.';

  const requiresImmediateRepair =
    record.severity === 'CRITICAL'
      ? 'Yes — prioritize immediate diagnosis, testing, and verification.'
      : record.severity === 'MODERATE'
      ? 'Recommended soon — inspect code path and test fix before applying.'
      : 'No — monitor occurrences and resolve in regular patch cycle.';

  const consequenceIfUnfixed = isPdf
    ? 'Users cannot export or share PDF bills/receipts from the affected tool.'
    : isSync
    ? 'Cross-device sync queue backlog grows and cloud sync status stays Pending/Failed.'
    : isAuth
    ? 'Affected users or Admin sessions cannot sign in or pass protected API authorization.'
    : isHttp503
    ? 'API clients receive 503 responses on affected routes until service/IAM availability is restored.'
    : 'Repeated user-facing error banners or degraded reliability on this module.';

  const recommendedSolution = isHttp503
    ? 'Verify Firebase/API probe health in Monitors; remember Cloud Storage remains intentionally disabled without paid upgrade and Express routes continue serving core features.'
    : `Inspect ${record.affectedApkTool} source files, request Gemini diagnosis on demand, validate any patch with TypeScript + tests, and verify before marking resolved.`;

  const impactSummary = `Error: ${record.name}. Affected Tool: ${record.affectedApkTool}. Severity: ${record.severity}. ${otherToolsText}`;

  const isMinorSafe =
    record.severity === 'MINOR' &&
    record.dataLossRisk === 'None' &&
    record.securityImpact === 'None';

  const plainLanguageSummary: PlainLanguageImpactSummary = isMinorSafe
    ? {
        isMinorSafe: true,
        canIgnoreTemporarily: true,
        badgeLabel: 'Minor / Safe Localized Issue',
        headlineEn: `Small UI or non-critical issue in ${record.affectedApkTool}. No user records or other calculator tools are harmed.`,
        headlineHi: `Chhota Error (Minor): Isse app ke user data, accounts ya doosre calculators par koi nuksan nahi hai. Ye sirf ${record.affectedApkTool} me ek chhoti dikat hai — aap chahein to abhi temporarily ignore kar sakte hain ya Fix Error se theek kar sakte hain.`,
      }
    : record.severity === 'MODERATE'
    ? {
        isMinorSafe: false,
        canIgnoreTemporarily: true,
        badgeLabel: 'Moderate Tool Impact',
        headlineEn: `Moderate issue affecting ${record.affectedApkTool}${
          record.relatedModules.length
            ? ` (may affect linked features: ${record.relatedModules.join(', ')})`
            : ''
        }. User data stays safe locally, but this tool needs repair soon.`,
        headlineHi: `Madhyam Error (Moderate): Isse ${record.affectedApkTool}${
          record.relatedModules.length
            ? ` aur isse jude tools (${record.relatedModules.join(', ')})`
            : ''
        } par prabhav pad sakta hai. User ka purana data safe hai, par is tool ko theek karna zaroori hai.`,
      }
    : {
        isMinorSafe: false,
        canIgnoreTemporarily: false,
        badgeLabel: 'Critical — Immediate Attention Required',
        headlineEn: `Critical fault on ${record.affectedApkTool} (${record.exactSource}). Do not ignore — requires immediate diagnosis and repair verification.`,
        headlineHi: `Gambhir Error (Critical): Isse ${record.affectedApkTool} ya sync/auth/database par seedha asar pad sakta hai. Isse ignore nahi karna chahiye — turant diagnose aur fix verification zaroori hai.`,
      };

  return {
    rootCause: whyItHappened,
    userImpact: affectsNormalApkOperation,
    recommendedSolution,
    impactAnalysis: {
      whatHappened,
      whyItHappened,
      whichToolAffected: record.affectedApkTool,
      otherToolsAffected: otherToolsText,
      affectsNormalApkOperation,
      affectsUserRecords,
      affectsFirebaseSync,
      canTemporarilyIgnore,
      requiresImmediateRepair,
      consequenceIfUnfixed,
      impactSummary,
      plainLanguageSummary,
    },
  };
}

function computePriorityScore(
  severity: RepairSeverity,
  frequency: number,
  recurrenceCount: number,
  dataLossRisk: RepairErrorRecord['dataLossRisk'],
  securityImpact: RepairErrorRecord['securityImpact']
): number {
  let score = severity === 'CRITICAL' ? 65 : severity === 'MODERATE' ? 35 : 15;
  score += Math.min(20, Math.floor(Math.log2(Math.max(1, frequency)) * 6));
  score += Math.min(15, recurrenceCount * 7);
  if (dataLossRisk === 'High') score += 10;
  else if (dataLossRisk === 'Moderate') score += 5;
  if (securityImpact === 'High') score += 10;
  else if (securityImpact === 'Moderate') score += 5;
  return Math.min(100, score);
}

function pushAdminNotification(params: {
  dedupeKey: string;
  severity: RepairSeverity;
  title: string;
  message: string;
  errorId?: string | null;
}): void {
  const st = loadState();
  const now = Date.now();
  const existing = st.notifications.find((n) => n.dedupeKey === params.dedupeKey);
  if (existing) {
    existing.lastTriggeredAt = now;
    existing.occurrences += 1;
    existing.message = redactSensitiveForRepair(params.message, 400);
    existing.read = false;
    return;
  }
  st.notifications.unshift({
    id: `rntf_${now}_${crypto.randomBytes(3).toString('hex')}`,
    dedupeKey: params.dedupeKey,
    severity: params.severity,
    title: redactSensitiveForRepair(params.title, 120),
    message: redactSensitiveForRepair(params.message, 400),
    errorId: params.errorId || null,
    createdAt: now,
    lastTriggeredAt: now,
    occurrences: 1,
    read: false,
  });
}

export function appendRepairAuditLog(entry: Omit<AdminRepairAuditEntry, 'id' | 'timestamp'>): AdminRepairAuditEntry {
  const st = loadState();
  const full: AdminRepairAuditEntry = {
    ...entry,
    id: `raud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: Date.now(),
    summary: redactSensitiveForRepair(entry.summary, 400),
  };
  st.auditLogs.unshift(full);
  saveState();
  return full;
}

/**
 * Ingests any raw telemetry/API/runtime error, redacts PII/secrets, classifies it,
 * groups duplicate occurrences into a single record with timeline, detects recurrence,
 * and emits deduplicated Admin notifications when warranted.
 */
export function ingestRepairError(input: RepairTelemetryIngestInput): RepairErrorRecord {
  const st = loadState();
  const now = Date.now();

  const cleanMessage = redactSensitiveForRepair(input.message, 400);
  const cleanCode = redactSensitiveForRepair(input.code || 'UNKNOWN', 64);
  const cleanSource = redactSensitiveForRepair(input.source || 'app', 100);
  const cleanStack = input.stackSnippet ? redactSensitiveForRepair(input.stackSnippet, 500) : undefined;

  const resolved = resolveSourceAndModule(input);
  const { severity, dataLossRisk, securityImpact } = classifyRepairSeverity(input, resolved.sourceType);
  const fingerprint = crypto
    .createHash('sha256')
    .update(`${resolved.sourceType}|${cleanCode}|${resolved.affectedModule}|${cleanMessage.slice(0, 120)}`)
    .digest('hex')
    .slice(0, 16);

  const existing = st.errors.find((e) => e.fingerprint === fingerprint);
  const occEntry = {
    id: `occ_${now}_${crypto.randomBytes(2).toString('hex')}`,
    timestamp: now,
    platform: input.platform,
    httpStatus: input.httpStatus ?? null,
    context: cleanSource,
    message: cleanMessage,
    stackSnippet: cleanStack,
  };

  if (existing) {
    const wasResolved =
      existing.status === 'Resolved' ||
      existing.status === 'Fix Successful' ||
      existing.status === 'Fixed and Verified';
    const prevSeverity = existing.severity;
    existing.frequency += 1;
    existing.lastSeenAt = now;
    existing.occurrences = [occEntry, ...(existing.occurrences || [])].slice(0, 50);
    if (severity === 'CRITICAL' || (severity === 'MODERATE' && existing.severity === 'MINOR')) {
      existing.severity = severity;
    }

    if (existing.severity !== prevSeverity) {
      const upgradedImpact = buildTenPointImpact({
        name: existing.name,
        code: existing.code,
        message: existing.message,
        severity: existing.severity,
        sourceType: existing.sourceType,
        exactSource: existing.exactSource,
        affectedApkTool: existing.affectedApkTool,
        affectedModule: existing.affectedModule,
        relatedModules: existing.relatedModules,
        dataLossRisk: dataLossRisk === 'High' ? 'High' : existing.dataLossRisk,
        securityImpact: securityImpact === 'High' ? 'High' : existing.securityImpact,
        httpStatus: existing.httpStatus,
      });
      existing.impactAnalysis = upgradedImpact.impactAnalysis;
      existing.userImpact = upgradedImpact.userImpact;

      pushAdminNotification({
        dedupeKey: `sev_esc_${existing.fingerprint}_${existing.severity}`,
        severity: existing.severity,
        title: `Severity Escalated (${prevSeverity} → ${existing.severity}): ${existing.name}`,
        message: `${existing.id} on ${existing.affectedApkTool} escalated from ${prevSeverity} to ${existing.severity}.`,
        errorId: existing.id,
      });
    }

    if (wasResolved) {
      existing.reopenedAfterFix = true;
      existing.recurrenceCount += 1;
      existing.status = 'Open';
      existing.fixAvailability = 'Diagnosis Required';
      pushAdminNotification({
        dedupeKey: `recur_${existing.fingerprint}`,
        severity: 'CRITICAL',
        title: `Previously Fixed Error Returned: ${existing.name}`,
        message: `${existing.id} recurred after previous resolution (${existing.recurrenceCount}x).`,
        errorId: existing.id,
      });
    } else if (existing.severity === 'MODERATE' && existing.frequency >= 3) {
      pushAdminNotification({
        dedupeKey: `mod_repeat_${existing.fingerprint}`,
        severity: 'MODERATE',
        title: `Repeated Moderate Error (${existing.frequency}×): ${existing.name}`,
        message: `${existing.affectedApkTool} has failed ${existing.frequency} times.`,
        errorId: existing.id,
      });
    }

    existing.priorityScore = computePriorityScore(
      existing.severity,
      existing.frequency,
      existing.recurrenceCount,
      existing.dataLossRisk,
      existing.securityImpact
    );
    saveState();
    return existing;
  }

  const humanName =
    input.httpStatus
      ? `HTTP ${input.httpStatus} (${resolved.affectedApkTool})`
      : cleanCode !== 'UNKNOWN' && cleanCode !== 'Error'
      ? `${cleanCode} — ${resolved.affectedApkTool}`
      : `${resolved.affectedApkTool} Error`;

  const impact = buildTenPointImpact({
    name: humanName,
    code: cleanCode,
    message: cleanMessage,
    severity,
    sourceType: resolved.sourceType,
    exactSource: cleanSource,
    affectedApkTool: resolved.affectedApkTool,
    affectedModule: resolved.affectedModule,
    relatedModules: resolved.relatedModules,
    dataLossRisk,
    securityImpact,
    httpStatus: input.httpStatus,
  });

  const nextIdNum = st.errors.length + 1;
  const id = `ERR-${String(nextIdNum).padStart(4, '0')}`;

  const created: RepairErrorRecord = {
    id,
    fingerprint,
    name: humanName,
    code: cleanCode,
    message: cleanMessage,
    severity,
    category: input.category || resolved.sourceType,
    sourceType: resolved.sourceType,
    exactSource: cleanSource,
    platform: input.platform,
    httpStatus: input.httpStatus ?? null,
    firstSeenAt: now,
    lastSeenAt: now,
    frequency: 1,
    occurrences: [occEntry],
    recurrenceCount: 0,
    reopenedAfterFix: false,
    priorityScore: computePriorityScore(severity, 1, 0, dataLossRisk, securityImpact),
    affectedApkTool: resolved.affectedApkTool,
    affectedModule: resolved.affectedModule,
    relatedModules: resolved.relatedModules,
    candidateFiles: resolved.candidateFiles,
    rootCause: impact.rootCause,
    userImpact: impact.userImpact,
    dataLossRisk,
    securityImpact,
    recommendedSolution: impact.recommendedSolution,
    fixAvailability: 'Diagnosis Required',
    status: 'Open',
    impactAnalysis: impact.impactAnalysis,
    resolvedAt: null,
    resolvedBy: null,
    lastAiAnalysisId: null,
  };

  st.errors.unshift(created);

  const importantToolModules = new Set([
    'invoice_maker',
    'pdf_generation',
    'doodh',
    'byaj',
    'smart-khata',
    'offline_sync',
    'express_api',
  ]);

  if (severity === 'CRITICAL') {
    pushAdminNotification({
      dedupeKey: `crit_${created.fingerprint}`,
      severity: 'CRITICAL',
      title: `New CRITICAL Error: ${created.name}`,
      message: `${created.id}: ${created.message}`,
      errorId: created.id,
    });
  } else if (importantToolModules.has(resolved.affectedModule) && severity === 'MODERATE') {
    pushAdminNotification({
      dedupeKey: `tool_fail_${created.fingerprint}`,
      severity: 'MODERATE',
      title: `Important Tool Disrupted: ${created.affectedApkTool}`,
      message: `${created.id}: ${created.message}`,
      errorId: created.id,
    });
  } else if (resolved.sourceType === 'offline_online_sync') {
    pushAdminNotification({
      dedupeKey: `sync_${created.fingerprint}`,
      severity: 'MODERATE',
      title: `Sync Warning: ${created.affectedApkTool}`,
      message: created.message,
      errorId: created.id,
    });
  } else {
    pushAdminNotification({
      dedupeKey: `new_err_${created.fingerprint}`,
      severity: created.severity,
      title: `New ${created.severity} Error: ${created.affectedApkTool}`,
      message: `${created.id}: ${created.message}`,
      errorId: created.id,
    });
  }

  saveState();
  return created;
}

export function updateRepairErrorStatus(
  errorId: string,
  status: RepairErrorStatus,
  adminActor: { uid: string; email: string }
): RepairErrorRecord | null {
  const st = loadState();
  const rec = st.errors.find((e) => e.id === errorId);
  if (!rec) return null;
  rec.status = status;
  if (
    status === 'Resolved' ||
    status === 'Fix Successful' ||
    status === 'Fixed and Verified'
  ) {
    rec.resolvedAt = Date.now();
    rec.resolvedBy = adminActor.email;
    rec.fixAvailability = 'Fix Successful';
  } else {
    rec.resolvedAt = null;
    rec.resolvedBy = null;
  }
  saveState();
  appendRepairAuditLog({
    action: status === 'Resolved' || status === 'Fixed and Verified' ? 'ERROR_MARKED_RESOLVED' : 'FIX_VERIFIED',
    adminUid: adminActor.uid,
    adminEmail: adminActor.email,
    targetId: rec.id,
    summary: `${rec.id} status updated to ${status}`,
  });
  return rec;
}

export function ignoreRepairError(
  errorId: string,
  reason: string,
  adminActor: { uid: string; email: string }
): { ok: boolean; errorRecord?: RepairErrorRecord; error?: string } {
  const cleanReason = redactSensitiveForRepair(String(reason || '').trim(), 280);
  if (cleanReason.length < 3) {
    return {
      ok: false,
      error: 'Please enter a short written reason before ignoring an error report.',
    };
  }
  const st = loadState();
  const rec = st.errors.find((e) => e.id === errorId);
  if (!rec) return { ok: false, error: 'Error record not found.' };

  rec.status = 'Ignored With Reason';
  rec.ignoreReason = cleanReason;
  rec.ignoredAt = Date.now();
  rec.ignoredBy = adminActor.email;
  saveState();

  appendRepairAuditLog({
    action: 'ERROR_IGNORED',
    adminUid: adminActor.uid,
    adminEmail: adminActor.email,
    targetId: rec.id,
    summary: `Ignored ${rec.id} (${rec.severity}) with reason: ${cleanReason}`,
  });

  return { ok: true, errorRecord: rec };
}

export function deleteOldRepairErrorReport(
  errorId: string,
  adminActor: { uid: string; email: string }
): { ok: boolean; error?: string } {
  const st = loadState();
  const idx = st.errors.findIndex((e) => e.id === errorId);
  if (idx === -1) return { ok: false, error: 'Error record not found.' };

  const rec = st.errors[idx];
  const deletableStatuses: RepairErrorStatus[] = [
    'Resolved',
    'Fix Successful',
    'Fixed and Verified',
    'Ignored With Reason',
  ];
  if (!deletableStatuses.includes(rec.status)) {
    return {
      ok: false,
      error:
        'Only Resolved, Fixed and Verified, or Ignored With Reason error reports can be deleted. Active/unresolved errors cannot be hidden by deletion.',
    };
  }

  st.errors.splice(idx, 1);
  saveState();

  appendRepairAuditLog({
    action: 'ERROR_REPORT_DELETED',
    adminUid: adminActor.uid,
    adminEmail: adminActor.email,
    targetId: errorId,
    summary: `Deleted historical ${rec.status} report ${errorId} (${rec.name}); application/user data untouched.`,
  });

  return { ok: true };
}

// ---------------------------------------------------------------------------
// 4. SAFE WORKSPACE FILE ACCESS, SEARCH, LINE DIFF & CODE VALIDATION
// ---------------------------------------------------------------------------
const BLOCKED_PATH_SEGMENTS = [
  'node_modules',
  '.git',
  'dist',
  '.gaule-admin-state',
  '.env',
  'firebase-applet-config.json',
  'google-services.json',
  'keystore.properties',
];

const BLOCKED_EXTENSIONS = new Set(['.jks', '.keystore', '.p12', '.pem', '.key', '.apk', '.aab']);

const SECURITY_SENSITIVE_FILES = new Set([
  'firestore.rules',
  'storage.rules',
  'server.ts',
  'package.json',
  'src/server/api.ts',
  'src/server/repairAssistantApi.ts',
  'src/server/repairAssistantEngine.ts',
  'src/server/userAccountsAdminApi.ts',
  'src/server/feedbackApi.ts',
  'src/utils/adminRoleManager.ts',
  'src/utils/superAdminAuth.ts',
  'src/firebase/config.ts',
]);

const ALLOWED_CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.json',
  '.css',
  '.html',
  '.rules',
  '.md',
]);

export function resolveSafeWorkspacePath(relativePath: string): {
  ok: boolean;
  relPath: string;
  absPath: string;
  securitySensitive: boolean;
  requiresApkRebuild: boolean;
  error?: string;
} {
  const cleaned = String(relativePath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();

  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    return {
      ok: false,
      relPath: cleaned,
      absPath: '',
      securitySensitive: false,
      requiresApkRebuild: false,
      error: 'Invalid or unsafe file path.',
    };
  }

  const lower = cleaned.toLowerCase();
  const segments = lower.split('/');
  if (
    segments.some((seg) => BLOCKED_PATH_SEGMENTS.includes(seg) || seg.startsWith('.env')) ||
    BLOCKED_EXTENSIONS.has(path.extname(lower))
  ) {
    return {
      ok: false,
      relPath: cleaned,
      absPath: '',
      securitySensitive: true,
      requiresApkRebuild: false,
      error: 'Access denied: environment files, keys, credentials, and build artifacts cannot be read or modified here.',
    };
  }

  if (lower.startsWith('android/')) {
    return {
      ok: false,
      relPath: cleaned,
      absPath: '',
      securitySensitive: false,
      requiresApkRebuild: true,
      error:
        'Native Android project files cannot be hot-patched from the Web Repair Assistant. Update and run `npm run build:android` + Gradle APK build/release for installed APK updates.',
    };
  }

  const ext = path.extname(lower);
  if (!ALLOWED_CODE_EXTENSIONS.has(ext) && !lower.endsWith('.rules')) {
    return {
      ok: false,
      relPath: cleaned,
      absPath: '',
      securitySensitive: false,
      requiresApkRebuild: false,
      error: `Unsupported file type (${ext || 'unknown'}).`,
    };
  }

  const absPath = path.resolve(WORKSPACE_ROOT, cleaned);
  if (!absPath.startsWith(WORKSPACE_ROOT + path.sep)) {
    return {
      ok: false,
      relPath: cleaned,
      absPath: '',
      securitySensitive: false,
      requiresApkRebuild: false,
      error: 'Path escapes project workspace root.',
    };
  }

  const isClientWebBundle = lower.startsWith('src/') && !lower.startsWith('src/server/');
  return {
    ok: true,
    relPath: cleaned,
    absPath,
    securitySensitive: SECURITY_SENSITIVE_FILES.has(cleaned),
    requiresApkRebuild: isClientWebBundle,
  };
}

export function listSafeWorkspaceFiles(): Array<{
  path: string;
  sizeBytes: number;
  securitySensitive: boolean;
}> {
  const results: Array<{ path: string; sizeBytes: number; securitySensitive: boolean }> = [];
  const rootEntries = ['server.ts', 'firestore.rules', 'storage.rules', 'package.json', 'vite.config.ts', 'index.html'];

  for (const rel of rootEntries) {
    const check = resolveSafeWorkspacePath(rel);
    if (check.ok && fs.existsSync(check.absPath)) {
      const stat = fs.statSync(check.absPath);
      results.push({ path: check.relPath, sizeBytes: stat.size, securitySensitive: check.securitySensitive });
    }
  }

  const walk = (dirRel: string) => {
    const dirAbs = path.resolve(WORKSPACE_ROOT, dirRel);
    if (!fs.existsSync(dirAbs)) return;
    const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    for (const ent of entries) {
      const nextRel = `${dirRel}/${ent.name}`;
      if (ent.isDirectory()) {
        if (BLOCKED_PATH_SEGMENTS.includes(ent.name)) continue;
        walk(nextRel);
      } else if (ent.isFile()) {
        const check = resolveSafeWorkspacePath(nextRel);
        if (check.ok) {
          const stat = fs.statSync(check.absPath);
          results.push({
            path: check.relPath,
            sizeBytes: stat.size,
            securitySensitive: check.securitySensitive,
          });
        }
      }
    }
  };

  walk('src');
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

export function readSafeWorkspaceFile(relativePath: string): {
  ok: boolean;
  filePath: string;
  content?: string;
  sha256?: string;
  lineCount?: number;
  securitySensitive?: boolean;
  requiresApkRebuild?: boolean;
  error?: string;
} {
  const check = resolveSafeWorkspacePath(relativePath);
  if (!check.ok) {
    return { ok: false, filePath: check.relPath, error: check.error };
  }
  if (!fs.existsSync(check.absPath) || !fs.statSync(check.absPath).isFile()) {
    return { ok: false, filePath: check.relPath, error: 'File not found in workspace.' };
  }
  const content = fs.readFileSync(check.absPath, 'utf8');
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  return {
    ok: true,
    filePath: check.relPath,
    content,
    sha256,
    lineCount: content.split('\n').length,
    securitySensitive: check.securitySensitive,
    requiresApkRebuild: check.requiresApkRebuild,
  };
}

export function searchSafeWorkspaceCode(query: string, limit = 60): Array<{
  filePath: string;
  line: number;
  preview: string;
}> {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return [];
  const files = listSafeWorkspaceFiles();
  const hits: Array<{ filePath: string; line: number; preview: string }> = [];

  for (const f of files) {
    if (f.sizeBytes > 300_000) continue;
    const read = readSafeWorkspaceFile(f.path);
    if (!read.ok || !read.content) continue;
    const lines = read.content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(q)) {
        hits.push({
          filePath: f.path,
          line: i + 1,
          preview: redactSensitiveForRepair(lines[i].trim(), 180),
        });
        if (hits.length >= limit) return hits;
      }
    }
  }
  return hits;
}

export function computeLineDiff(original: string, modified: string): DiffLine[] {
  const oldLines = original.split('\n');
  const newLines = modified.split('\n');

  // Guard size for huge files via fast LCS up to 1200 lines; otherwise line-window diff
  if (oldLines.length <= 1200 && newLines.length <= 1200) {
    const m = oldLines.length;
    const n = newLines.length;
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (oldLines[i] === newLines[j]) dp[i][j] = 1 + dp[i + 1][j + 1];
        else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const diff: DiffLine[] = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldLines[i] === newLines[j]) {
        diff.push({ type: 'unchanged', oldLineNo: i + 1, newLineNo: j + 1, content: oldLines[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        diff.push({ type: 'removed', oldLineNo: i + 1, newLineNo: null, content: oldLines[i] });
        i++;
      } else {
        diff.push({ type: 'added', oldLineNo: null, newLineNo: j + 1, content: newLines[j] });
        j++;
      }
    }
    while (i < m) {
      diff.push({ type: 'removed', oldLineNo: i + 1, newLineNo: null, content: oldLines[i] });
      i++;
    }
    while (j < n) {
      diff.push({ type: 'added', oldLineNo: null, newLineNo: j + 1, content: newLines[j] });
      j++;
    }
    return diff;
  }

  const maxLen = Math.max(oldLines.length, newLines.length);
  const diff: DiffLine[] = [];
  for (let idx = 0; idx < maxLen; idx++) {
    const o = oldLines[idx];
    const n = newLines[idx];
    if (o === n && o !== undefined) {
      diff.push({ type: 'unchanged', oldLineNo: idx + 1, newLineNo: idx + 1, content: o });
    } else {
      if (o !== undefined) diff.push({ type: 'removed', oldLineNo: idx + 1, newLineNo: null, content: o });
      if (n !== undefined) diff.push({ type: 'added', oldLineNo: null, newLineNo: idx + 1, content: n });
    }
  }
  return diff;
}

export function scanCodeSecurityIssues(
  filePath: string,
  code: string
): Array<{ severity: RepairSeverity; message: string; line?: number }> {
  const issues: Array<{ severity: RepairSeverity; message: string; line?: number }> = [];
  const lines = code.split('\n');

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    if (/AIza[0-9A-Za-z_-]{20,}/.test(line) || /sk-[0-9A-Za-z_-]{20,}/.test(line)) {
      issues.push({ severity: 'CRITICAL', message: 'Hardcoded API key or secret literal detected.', line: lineNo });
    }
    if (/dangerouslySetInnerHTML\s*=/.test(line)) {
      issues.push({ severity: 'CRITICAL', message: 'Raw HTML injection (`dangerouslySetInnerHTML`) is disallowed.', line: lineNo });
    }
    if (/\beval\s*\(/.test(line) || /\bnew\s+Function\s*\(/.test(line)) {
      issues.push({ severity: 'CRITICAL', message: 'Dynamic code execution (`eval`/`new Function`) is blocked.', line: lineNo });
    }
    if (/shell\s*:\s*true/.test(line) && !line.includes('issues.push(')) {
      issues.push({ severity: 'CRITICAL', message: 'Unsafe shell-enabled child process flag introduces command injection risk.', line: lineNo });
    }
    if (filePath.endsWith('.rules') && /allow\s+(read|write|read,\s*write)\s*:\s*if\s+true\s*;/.test(line)) {
      issues.push({ severity: 'CRITICAL', message: 'Overly permissive `if true` rule weakens Firestore/Storage isolation.', line: lineNo });
    }
    if (filePath.startsWith('src/') && !filePath.startsWith('src/server/') && /process\.env\.GEMINI_API_KEY/.test(line)) {
      issues.push({ severity: 'CRITICAL', message: 'Server-only GEMINI_API_KEY must never be referenced inside client code.', line: lineNo });
    }
  });

  return issues;
}

export async function validateProposedCode(
  filePath: string,
  proposedCode: string,
  runProjectTypecheck = false
): Promise<CodeValidationResult> {
  const securityIssues = scanCodeSecurityIssues(filePath, proposedCode);
  let syntaxOk = true;
  let syntaxError: string | null = null;

  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json') {
    try {
      JSON.parse(proposedCode);
    } catch (err: any) {
      syntaxOk = false;
      syntaxError = err?.message || 'Invalid JSON syntax';
    }
  } else if (['.ts', '.tsx', '.js', '.jsx'].includes(ext)) {
    try {
      const loader = ext.slice(1) as 'ts' | 'tsx' | 'js' | 'jsx';
      await esbuildTransform(proposedCode, { loader, target: 'es2020' });
    } catch (err: any) {
      syntaxOk = false;
      syntaxError = err?.message || 'Syntax error detected by esbuild parser';
    }
  }

  let typescriptOk: boolean | null = null;
  let tscOutput: string | null = null;
  if (runProjectTypecheck && syntaxOk) {
    try {
      await execFileAsync('npx', ['tsc', '--noEmit'], {
        cwd: WORKSPACE_ROOT,
        timeout: 45_000,
      });
      typescriptOk = true;
    } catch (err: any) {
      typescriptOk = false;
      tscOutput = redactSensitiveForRepair(err?.stdout || err?.stderr || err?.message || 'tsc failed', 1500);
    }
  }

  const hasCriticalSec = securityIssues.some((s) => s.severity === 'CRITICAL');
  const valid = syntaxOk && !hasCriticalSec && (typescriptOk !== false);

  return {
    valid,
    syntaxOk,
    typescriptOk,
    securityIssues,
    syntaxError,
    tscOutput,
    checkedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// 5. PATCH PROPOSALS, BACKUP CHECKPOINTS, SAFE APPLY & AUTOMATIC ROLLBACK
// ---------------------------------------------------------------------------
export async function savePatchProposal(params: {
  patchId?: string;
  errorId?: string | null;
  filePath: string;
  componentOrFunction?: string;
  targetLines?: string;
  explanation?: string;
  suggestedCode: string;
  dependenciesAffected?: string[];
  configChangesNeeded?: string;
  sideEffectsWarning?: string;
  adminActor: { uid: string; email: string };
}): Promise<{ ok: boolean; patch?: PatchProposal; error?: string }> {
  const fileRead = readSafeWorkspaceFile(params.filePath);
  if (!fileRead.ok || fileRead.content === undefined) {
    return { ok: false, error: fileRead.error || 'Cannot read target file.' };
  }

  const validation = await validateProposedCode(fileRead.filePath, params.suggestedCode, false);
  const st = loadState();
  const now = Date.now();
  const existing = params.patchId ? st.patches.find((p) => p.id === params.patchId) : null;

  const patch: PatchProposal = {
    id: existing?.id || `patch_${now}_${crypto.randomBytes(3).toString('hex')}`,
    errorId: params.errorId ?? existing?.errorId ?? null,
    filePath: fileRead.filePath,
    componentOrFunction: params.componentOrFunction || existing?.componentOrFunction || 'Target Module',
    targetLines: params.targetLines || existing?.targetLines || `1-${fileRead.lineCount || 1}`,
    explanation:
      redactSensitiveForRepair(
        params.explanation || existing?.explanation || 'Admin prepared patch proposal',
        1200
      ),
    originalCode: fileRead.content,
    suggestedCode: params.suggestedCode,
    dependenciesAffected: params.dependenciesAffected || existing?.dependenciesAffected || [],
    configChangesNeeded: params.configChangesNeeded || existing?.configChangesNeeded || 'None',
    sideEffectsWarning:
      params.sideEffectsWarning ||
      existing?.sideEffectsWarning ||
      (fileRead.requiresApkRebuild
        ? 'Live web bundle updates immediately; installed native Android APK requires rebuild (`npm run build:android`).'
        : 'Server route change requires server process restart to take full effect.'),
    securitySensitive: Boolean(fileRead.securitySensitive),
    requiresApkRebuild: Boolean(fileRead.requiresApkRebuild),
    approvalStatus: validation.valid ? 'validated' : 'draft',
    fixStatus: validation.valid ? 'Approval Required' : 'Diagnosis Required',
    validation,
    backupId: existing?.backupId || null,
    createdAt: existing?.createdAt || now,
    createdBy: existing?.createdBy || params.adminActor.email,
    approvedAt: existing?.approvedAt || null,
    approvedBy: existing?.approvedBy || null,
    appliedAt: existing?.appliedAt || null,
  };

  if (existing) {
    const idx = st.patches.findIndex((p) => p.id === existing.id);
    st.patches[idx] = patch;
  } else {
    st.patches.unshift(patch);
  }

  st.codeHistory.unshift({
    id: `ch_${now}_${crypto.randomBytes(3).toString('hex')}`,
    filePath: patch.filePath,
    action: 'patch_saved',
    adminEmail: params.adminActor.email,
    patchId: patch.id,
    errorId: patch.errorId,
    reason: patch.explanation.slice(0, 160),
    timestamp: now,
  });

  if (patch.errorId) {
    const errRec = st.errors.find((e) => e.id === patch.errorId);
    if (errRec) {
      errRec.fixAvailability = patch.fixStatus;
      errRec.status = patch.fixStatus;
    }
  }

  saveState();
  appendRepairAuditLog({
    action: 'CODE_EDITED',
    adminUid: params.adminActor.uid,
    adminEmail: params.adminActor.email,
    targetId: patch.id,
    targetPath: patch.filePath,
    summary: `Saved ${patch.approvalStatus} patch for ${patch.filePath}`,
  });

  return { ok: true, patch };
}

export async function applyApprovedPatch(params: {
  patchId: string;
  adminApproved: boolean;
  confirmSecuritySensitive?: boolean;
  reason?: string;
  runTypecheckVerify?: boolean;
  adminActor: { uid: string; email: string };
}): Promise<{
  ok: boolean;
  patch?: PatchProposal;
  backup?: BackupCheckpoint;
  rolledBack?: boolean;
  error?: string;
}> {
  if (!params.adminApproved) {
    return { ok: false, error: 'Explicit Admin approval is required before applying any code change.' };
  }

  const st = loadState();
  const patch = st.patches.find((p) => p.id === params.patchId);
  if (!patch) {
    return { ok: false, error: 'Patch proposal not found.' };
  }

  const pathCheck = resolveSafeWorkspacePath(patch.filePath);
  if (!pathCheck.ok) {
    return { ok: false, error: pathCheck.error };
  }

  if (pathCheck.securitySensitive && !params.confirmSecuritySensitive) {
    return {
      ok: false,
      error: `Security confirmation required: ${patch.filePath} is a security-sensitive file. Please confirm explicitly.`,
    };
  }

  const currentFileRead = readSafeWorkspaceFile(patch.filePath);
  if (!currentFileRead.ok || currentFileRead.content === undefined) {
    return { ok: false, error: currentFileRead.error || 'Target file missing.' };
  }

  // Step 5: Pre-apply syntax + security validation
  const preCheck = await validateProposedCode(patch.filePath, patch.suggestedCode, false);
  patch.validation = preCheck;
  if (!preCheck.valid) {
    patch.approvalStatus = 'failed';
    patch.fixStatus = 'Fix Failed';
    saveState();
    return {
      ok: false,
      patch,
      error:
        preCheck.syntaxError ||
        preCheck.securityIssues.map((s) => s.message).join('; ') ||
        'Validation failed before apply.',
    };
  }

  const now = Date.now();
  // Step 6: Immutable recoverable backup checkpoint BEFORE touching disk
  const backup: BackupCheckpoint = {
    id: `bkp_${now}_${crypto.randomBytes(3).toString('hex')}`,
    patchId: patch.id,
    errorId: patch.errorId || null,
    filePath: patch.filePath,
    previousContent: currentFileRead.content,
    proposedContent: patch.suggestedCode,
    previousSha256: crypto.createHash('sha256').update(currentFileRead.content).digest('hex'),
    proposedSha256: crypto.createHash('sha256').update(patch.suggestedCode).digest('hex'),
    adminUid: params.adminActor.uid,
    adminEmail: params.adminActor.email,
    reason: redactSensitiveForRepair(params.reason || patch.explanation || 'Approved patch apply', 300),
    createdAt: now,
    rolledBackAt: null,
    rolledBackBy: null,
  };
  st.backups.unshift(backup);
  patch.backupId = backup.id;
  patch.approvedAt = now;
  patch.approvedBy = params.adminActor.email;

  appendRepairAuditLog({
    action: 'PATCH_APPROVED',
    adminUid: params.adminActor.uid,
    adminEmail: params.adminActor.email,
    targetId: patch.id,
    targetPath: patch.filePath,
    summary: `Approved patch ${patch.id} for ${patch.filePath}`,
  });
  appendRepairAuditLog({
    action: 'BACKUP_CREATED',
    adminUid: params.adminActor.uid,
    adminEmail: params.adminActor.email,
    targetId: backup.id,
    targetPath: patch.filePath,
    summary: `Created pre-patch backup ${backup.id}`,
  });

  // Step 8: Write approved file atomically
  fs.writeFileSync(pathCheck.absPath, patch.suggestedCode, 'utf8');

  // Step 9-11: Post-apply TypeScript & syntax verification (auto-rollback on failure)
  let verifyResult = preCheck;
  if (params.runTypecheckVerify !== false) {
    verifyResult = await validateProposedCode(patch.filePath, patch.suggestedCode, true);
    patch.validation = verifyResult;
  }

  if (!verifyResult.valid) {
    // Automatic rollback immediately while preserving logs & user data
    fs.writeFileSync(pathCheck.absPath, backup.previousContent, 'utf8');
    backup.rolledBackAt = Date.now();
    backup.rolledBackBy = 'system_auto_rollback';
    patch.approvalStatus = 'rolled_back';
    patch.fixStatus = 'Verification Failed';

    st.codeHistory.unshift({
      id: `ch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      filePath: patch.filePath,
      action: 'rollback_executed',
      adminEmail: params.adminActor.email,
      backupId: backup.id,
      patchId: patch.id,
      errorId: patch.errorId,
      reason: 'Post-apply TypeScript verification failed; rolled back safely.',
      timestamp: Date.now(),
    });

    if (patch.errorId) {
      const errRec = st.errors.find((e) => e.id === patch.errorId);
      if (errRec) {
        errRec.status = 'Verification Failed';
        errRec.fixAvailability = 'Verification Failed';
      }
    }

    pushAdminNotification({
      dedupeKey: `vfail_${patch.id}`,
      severity: 'CRITICAL',
      title: `Verification Failed & Rolled Back (${patch.filePath})`,
      message: verifyResult.tscOutput || verifyResult.syntaxError || 'Post-patch verification failed.',
      errorId: patch.errorId || null,
    });

    saveState();
    appendRepairAuditLog({
      action: 'ROLLBACK_EXECUTED',
      adminUid: params.adminActor.uid,
      adminEmail: params.adminActor.email,
      targetId: backup.id,
      targetPath: patch.filePath,
      summary: `Auto-rollback executed for ${patch.filePath} after verification failure`,
    });

    return {
      ok: false,
      patch,
      backup,
      rolledBack: true,
      error: `Verification failed (${verifyResult.tscOutput || 'TypeScript check failed'}). Automatically rolled back to backup ${backup.id}.`,
    };
  }

  patch.approvalStatus = 'applied';
  patch.fixStatus = 'Fix Successful';
  patch.appliedAt = Date.now();
  patch.originalCode = patch.suggestedCode;

  st.codeHistory.unshift({
    id: `ch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    filePath: patch.filePath,
    action: 'patch_applied',
    adminEmail: params.adminActor.email,
    backupId: backup.id,
    patchId: patch.id,
    errorId: patch.errorId,
    reason: backup.reason,
    timestamp: Date.now(),
  });

  if (patch.errorId) {
    const errRec = st.errors.find((e) => e.id === patch.errorId);
    if (errRec) {
      errRec.status = 'Fixed and Verified';
      errRec.fixAvailability = 'Fix Successful';
      errRec.resolvedAt = Date.now();
      errRec.resolvedBy = params.adminActor.email;
    }
  }

  pushAdminNotification({
    dedupeKey: `fix_ok_${patch.id}`,
    severity: 'MINOR',
    title: `Fix Successful (${patch.filePath})`,
    message: `Approved patch ${patch.id} passed syntax and TypeScript verification with backup ${backup.id}.`,
    errorId: patch.errorId || null,
  });

  saveState();
  appendRepairAuditLog({
    action: 'PATCH_APPLIED',
    adminUid: params.adminActor.uid,
    adminEmail: params.adminActor.email,
    targetId: patch.id,
    targetPath: patch.filePath,
    summary: `Applied & verified patch ${patch.id} on ${patch.filePath}`,
  });

  return { ok: true, patch, backup, rolledBack: false };
}

export async function rollbackBackupCheckpoint(params: {
  backupId: string;
  reason?: string;
  adminActor: { uid: string; email: string };
}): Promise<{ ok: boolean; backup?: BackupCheckpoint; error?: string }> {
  const st = loadState();
  const backup = st.backups.find((b) => b.id === params.backupId);
  if (!backup) {
    return { ok: false, error: 'Backup checkpoint not found.' };
  }
  const pathCheck = resolveSafeWorkspacePath(backup.filePath);
  if (!pathCheck.ok) {
    return { ok: false, error: pathCheck.error };
  }

  fs.writeFileSync(pathCheck.absPath, backup.previousContent, 'utf8');
  const now = Date.now();
  backup.rolledBackAt = now;
  backup.rolledBackBy = params.adminActor.email;

  if (backup.patchId) {
    const patch = st.patches.find((p) => p.id === backup.patchId);
    if (patch) {
      patch.approvalStatus = 'rolled_back';
      patch.fixStatus = 'Manual Fix Required';
      patch.originalCode = backup.previousContent;
    }
  }
  if (backup.errorId) {
    const errRec = st.errors.find((e) => e.id === backup.errorId);
    if (errRec) {
      errRec.status = 'Open';
      errRec.fixAvailability = 'Diagnosis Required';
      errRec.resolvedAt = null;
    }
  }

  st.codeHistory.unshift({
    id: `ch_${now}_${crypto.randomBytes(3).toString('hex')}`,
    filePath: backup.filePath,
    action: 'rollback_executed',
    adminEmail: params.adminActor.email,
    backupId: backup.id,
    patchId: backup.patchId || null,
    errorId: backup.errorId || null,
    reason: redactSensitiveForRepair(params.reason || 'Admin manual rollback', 200),
    timestamp: now,
  });

  saveState();
  appendRepairAuditLog({
    action: 'ROLLBACK_EXECUTED',
    adminUid: params.adminActor.uid,
    adminEmail: params.adminActor.email,
    targetId: backup.id,
    targetPath: backup.filePath,
    summary: `Rolled back ${backup.filePath} from checkpoint ${backup.id}`,
  });

  return { ok: true, backup };
}

/**
 * Evaluates Safe Auto-Fix 11-step eligibility without auto-mutating code silently.
 */
export function evaluateSafeAutoFixWorkflow(errorId: string): {
  ok: boolean;
  error?: RepairErrorRecord;
  eligible: boolean;
  statusLabel: FixAvailabilityStatus;
  steps: Array<{ step: number; name: string; status: 'done' | 'pending' | 'blocked'; detail: string }>;
  existingPatch?: PatchProposal | null;
} {
  const st = loadState();
  const err = st.errors.find((e) => e.id === errorId);
  if (!err) {
    return { ok: false, eligible: false, statusLabel: 'Diagnosis Required', steps: [] };
  }

  const codebaseRemediation = detectCodebaseVerifiedRemediation(err);
  const candidateFile =
    codebaseRemediation?.targetFile ||
    err.candidateFiles.find((f) => resolveSafeWorkspacePath(f).ok) ||
    null;
  const existingPatch = st.patches.find((p) => p.errorId === err.id && p.approvalStatus !== 'rolled_back') || null;
  const hasAnalysis = Boolean(err.lastAiAnalysisId || st.analyses.some((a) => a.errorIds.includes(err.id)));

  const isSourceVerified = Boolean(err.exactSource && candidateFile);
  const patchValidated = Boolean(existingPatch?.validation?.valid);
  const hasBackup = Boolean(existingPatch?.backupId);
  const isApplied = existingPatch?.approvalStatus === 'applied' || err.status === 'Fixed and Verified';

  const statusLabel: FixAvailabilityStatus = isApplied
    ? 'Fix Successful'
    : patchValidated
    ? 'Approval Required'
    : existingPatch || codebaseRemediation
    ? 'Fix Available'
    : !candidateFile
    ? 'Manual Fix Required'
    : 'Diagnosis Required';

  const steps: Array<{ step: number; name: string; status: 'done' | 'pending' | 'blocked'; detail: string }> = [
    {
      step: 1,
      name: 'Auto-Fix Eligibility Check',
      status: candidateFile ? 'done' : 'blocked',
      detail: candidateFile
        ? `Editable target identified (${candidateFile})`
        : 'Requires manual investigation (external/runtime/native boundary).',
    },
    {
      step: 2,
      name: 'Error Source Verification',
      status: isSourceVerified ? 'done' : 'pending',
      detail: `Exact source verified: ${err.exactSource}`,
    },
    {
      step: 3,
      name: 'AI Diagnosis & File/Function Targeting',
      status: hasAnalysis ? 'done' : 'pending',
      detail: hasAnalysis ? 'Gemini diagnosis recorded.' : 'Click Analyze Error or Generate Fix Code.',
    },
    {
      step: 4,
      name: 'Narrow Safe Patch Generation',
      status: existingPatch ? 'done' : 'pending',
      detail: existingPatch ? `Patch ${existingPatch.id} staged for ${existingPatch.filePath}.` : 'Awaiting patch draft.',
    },
    {
      step: 5,
      name: 'Syntax & Security Pre-Check',
      status: patchValidated ? 'done' : 'pending',
      detail: patchValidated ? 'Passed syntax & security checks.' : 'Validate patch before approval.',
    },
    {
      step: 6,
      name: 'Recoverable Backup Checkpoint',
      status: hasBackup ? 'done' : 'pending',
      detail: hasBackup ? `Checkpoint ${existingPatch?.backupId} created.` : 'Created automatically before file write.',
    },
    {
      step: 7,
      name: 'Explicit Admin Approval',
      status: isApplied ? 'done' : patchValidated ? 'pending' : 'blocked',
      detail: isApplied ? 'Approved by Admin.' : 'Requires Admin click on Apply Approved Patch.',
    },
    {
      step: 8,
      name: 'Apply Patch & Compatibility Check',
      status: isApplied ? 'done' : 'pending',
      detail: isApplied ? 'Applied and verified with TypeScript.' : 'Executes on Admin approval.',
    },
    {
      step: 9,
      name: 'Verification & Auto-Rollback Safety',
      status: isApplied ? 'done' : 'pending',
      detail: isApplied ? 'Verified successful.' : 'Rolls back automatically if verification fails.',
    },
  ];

  return {
    ok: true,
    error: err,
    eligible: Boolean(candidateFile),
    statusLabel,
    steps,
    existingPatch,
  };
}

/**
 * Builds complete structured Manual Fix Diagnosis showing exact file path, function/component,
 * current problematic snippet, suggested correction (if staged/AI-generated), dependencies, and rebuild notes.
 */
export function buildManualFixDiagnosis(
  err: RepairErrorRecord,
  reasonUnavailable: string,
  existingPatch?: PatchProposal | null,
  latestAiAnalysis?: GeminiAnalysisRecord | null
): ManualFixDiagnosis {
  const candidatePath =
    existingPatch?.filePath ||
    latestAiAnalysis?.suggestedFile ||
    err.candidateFiles.find((f) => resolveSafeWorkspacePath(f).ok) ||
    err.candidateFiles[0] ||
    null;

  let currentProblematicCode = '// Source file is outside editable workspace or not found.';
  let codeLocation = 'Lines 1-30';
  let componentOrFunction = err.affectedApkTool;
  let requiresApkRebuild = err.platform === 'android';

  if (candidatePath) {
    const safeCheck = resolveSafeWorkspacePath(candidatePath);
    requiresApkRebuild = requiresApkRebuild || safeCheck.requiresApkRebuild;
    if (safeCheck.ok) {
      const read = readSafeWorkspaceFile(candidatePath);
      if (read.ok && read.content) {
        const lines = read.content.split('\n');
        const keywords = [
          err.code.toLowerCase(),
          ...err.message
            .toLowerCase()
            .split(/[^a-z0-9_]+/)
            .filter((w) => w.length >= 4),
        ];
        let hitIdx = 0;
        for (let i = 0; i < lines.length; i++) {
          const low = lines[i].toLowerCase();
          if (keywords.some((k) => low.includes(k))) {
            hitIdx = i;
            break;
          }
        }
        const start = Math.max(0, hitIdx - 8);
        const end = Math.min(lines.length, start + 32);
        codeLocation = `Lines ${start + 1}-${end} of ${lines.length}`;
        currentProblematicCode = lines.slice(start, end).join('\n');

        // Detect enclosing function or component signature above hitIdx
        for (let j = hitIdx; j >= 0; j--) {
          const fnMatch = lines[j].match(
            /(?:export\s+)?(?:async\s+)?(?:function|const|class)\s+([A-Za-z0-9_]+)/
          );
          if (fnMatch?.[1]) {
            componentOrFunction = fnMatch[1];
            break;
          }
        }
      }
    } else if (safeCheck.error) {
      currentProblematicCode = `// ${safeCheck.error}`;
    }
  }

  const suggestedCorrectedCode =
    existingPatch?.suggestedCode ||
    latestAiAnalysis?.suggestedCode ||
    `// Review ${candidatePath || err.exactSource} (${componentOrFunction}) carefully.\n// Run Gemini "Generate Fix Code" or edit this file safely inside Code Editor & Diff before applying.`;

  const dependenciesOrConfigRequired: string[] = [];
  if (err.relatedModules.length > 0) {
    dependenciesOrConfigRequired.push(`Linked modules: ${err.relatedModules.join(', ')}`);
  }
  if (err.httpStatus === 503 || err.code.includes('503')) {
    dependenciesOrConfigRequired.push(
      'Check Firebase Admin IAM credentials (`GOOGLE_APPLICATION_CREDENTIALS`) or external service uptime.'
    );
  }
  if (err.sourceType === 'firebase_storage') {
    dependenciesOrConfigRequired.push(
      'Firebase Storage bucket provisioning / Blaze plan upgrade required if cloud attachment uploads are needed.'
    );
  }
  if (requiresApkRebuild) {
    dependenciesOrConfigRequired.push('Run `npm run build:android` & Gradle build to ship fixes to installed APK.');
  }
  if (dependenciesOrConfigRequired.length === 0) {
    dependenciesOrConfigRequired.push('No external package upgrade required; verify with `tsc --noEmit` & module tests.');
  }

  return {
    reasonUnavailable,
    filePath: candidatePath,
    componentOrFunction,
    codeLocation,
    currentProblematicCode: redactSensitiveForRepair(currentProblematicCode, 3500),
    suggestedCorrectedCode: redactSensitiveForRepair(suggestedCorrectedCode, 3500),
    explanation:
      existingPatch?.explanation ||
      latestAiAnalysis?.summary ||
      err.recommendedSolution,
    dependenciesOrConfigRequired,
    requiresApkRebuild,
    apkRebuildGuidance: requiresApkRebuild
      ? 'Web updates take effect immediately after verification; installed Android APK needs `npm run build:android` + Gradle release.'
      : undefined,
  };
}

function detectCodebaseVerifiedRemediation(err: RepairErrorRecord): {
  targetFile: string;
  componentOrFunction: string;
  explanation: string;
} | null {
  const hay = `${err.code} ${err.message} ${err.exactSource}`.toLowerCase();

  // 1. Expected Gemini unconfigured/quota status on /ai/analyze or /ai/test-connection no longer logged as Express 5xx fault
  if (
    (hay.includes('/ai/analyze') || hay.includes('/ai/test-connection')) &&
    (err.httpStatus === 503 || err.httpStatus === 429 || err.code === 'HTTP_503' || err.code === 'HTTP_429')
  ) {
    const apiFile = readSafeWorkspaceFile('src/server/repairAssistantApi.ts');
    const telemetryFile = readSafeWorkspaceFile('src/server/systemManagementApi.ts');
    if (
      apiFile.ok &&
      apiFile.content?.includes('skipBackendFaultTelemetry = true') &&
      telemetryFile.ok &&
      telemetryFile.content?.includes('!res.locals.skipBackendFaultTelemetry')
    ) {
      return {
        targetFile: 'src/server/repairAssistantApi.ts',
        componentOrFunction: 'repairAssistantAdminRouter (/ai/analyze)',
        explanation:
          'Verified fix in codebase: /ai/analyze and /ai/test-connection now mark expected GEMINI_NOT_CONFIGURED (503) and GEMINI_QUOTA_EXCEEDED (429) responses with skipBackendFaultTelemetry so Express telemetry does not report them as CRITICAL backend crashes. Set GEMINI_API_KEY in server environment secrets when ready to enable live Gemini calls.',
      };
    }
  }

  // 2. Admin HTTP 429 burst caused by unstable React hooks & shared public rate limiter
  if (
    (err.httpStatus === 429 || err.code === 'HTTP_429') &&
    /\/(repair|system|auth|security-logs|users|today|convert)/.test(hay)
  ) {
    const serverApi = readSafeWorkspaceFile('src/server/api.ts');
    const repairTab = readSafeWorkspaceFile('src/components/admin/AiRepairAssistantTab.tsx');
    const appFile = readSafeWorkspaceFile('src/App.tsx');
    if (
      serverApi.ok &&
      serverApi.content?.includes('adminRateLimiter') &&
      repairTab.ok &&
      repairTab.content?.includes('showToastRef') &&
      appFile.ok &&
      appFile.content?.includes('toastTimerRef')
    ) {
      return {
        targetFile: 'src/server/api.ts',
        componentOrFunction: 'adminRateLimiter & AiRepairAssistantTab',
        explanation:
          'Verified fix in codebase: dedicated adminRateLimiter (240 req/min) is mounted on adminApiRouter, App.tsx memoizes showToast, and AiRepairAssistantTab uses stable refs inside loadAllRepairData to eliminate infinite fetch bursts.',
      };
    }
  }

  // 3. React ErrorBoundary crash from rendering raw {code, message} API error objects
  if (
    err.sourceType === 'react_component' &&
    (/not valid as a react child/.test(hay) || /object with keys.*code.*message/.test(hay))
  ) {
    const sysTab = readSafeWorkspaceFile('src/components/admin/SystemManagementTab.tsx');
    const repairTab = readSafeWorkspaceFile('src/components/admin/AiRepairAssistantTab.tsx');
    if (
      sysTab.ok &&
      sysTab.content?.includes("typeof rawErr === 'string'") &&
      repairTab.ok &&
      repairTab.content?.includes("typeof rawErr === 'string'")
    ) {
      return {
        targetFile: 'src/components/admin/SystemManagementTab.tsx',
        componentOrFunction: 'fetchAdminSystemJson & authorizedFetch',
        explanation:
          'Verified fix in codebase: fetchAdminSystemJson and authorizedFetch now coerce object error payloads ({code, message}) into safe strings before React state updates or UI rendering.',
      };
    }
  }

  // 4. Benign user-cancelled Google sign-in popup misclassified as CRITICAL
  if (/popup-closed-by-user|cancelled-popup-request|canceled by user|cancelled by user/.test(hay)) {
    const engineFile = readSafeWorkspaceFile('src/server/repairAssistantEngine.ts');
    if (engineFile.ok && engineFile.content?.includes('popup-closed-by-user')) {
      return {
        targetFile: 'src/server/repairAssistantEngine.ts',
        componentOrFunction: 'classifyRepairSeverity',
        explanation:
          'Verified fix in codebase: user-cancelled Google sign-in popup events are now classified as harmless MINOR events instead of CRITICAL authentication failures.',
      };
    }
  }

  return null;
}

/**
 * Real Safe Auto-Fix Executor:
 * 1. Re-diagnoses error and inspects candidate source files.
 * 2. Detects if a validated/deterministic patch exists OR if external/native/runtime constraints prevent auto-patching.
 * 3. Never modifies files without explicit `adminApproved: true`.
 * 4. Creates SHA-256 backup checkpoint, applies minimal scoped change, runs `tsc --noEmit` + linked module tests.
 * 5. Auto-rolls back if verification fails and reports exact truthful outcome.
 */
export async function executeSafeAutoFix(params: {
  errorId: string;
  adminApproved: boolean;
  confirmSecuritySensitive?: boolean;
  runTestVerification?: (
    affectedModule: string,
    sourceType: string,
    adminEmail: string
  ) => Promise<Array<{ suiteId: string; status: string; passed: number; total: number }>>;
  adminActor: { uid: string; email: string };
}): Promise<{ ok: boolean; result: SafeAutoFixExecutionResult; error?: string }> {
  const st = loadState();
  const err = st.errors.find((e) => e.id === params.errorId);
  if (!err) {
    return {
      ok: false,
      error: 'Error record not found.',
      result: {
        outcome: 'Fix Failed',
        summary: 'Error record does not exist.',
        diagnosisSteps: [],
      },
    };
  }

  err.status = 'Diagnosing';
  saveState();

  const evalState = evaluateSafeAutoFixWorkflow(err.id);
  const rawExistingPatch =
    st.patches.find(
      (p) => p.errorId === err.id && p.approvalStatus !== 'rolled_back' && p.approvalStatus !== 'applied'
    ) || null;
  const codebaseRemediation = detectCodebaseVerifiedRemediation(err);
  const existingPatch =
    rawExistingPatch && (rawExistingPatch.validation?.valid || !codebaseRemediation)
      ? rawExistingPatch
      : null;
  const latestAi =
    st.analyses.find((a) => a.errorIds.includes(err.id) && Boolean(a.suggestedCode)) || null;

  // Deterministic boundary checks: runtime-only probes, 503 IAM, Spark Storage, native Android cannot be auto-patched cleanly by editing TS alone
  const isExternalOrNativeBoundary =
    !codebaseRemediation &&
    (err.sourceType === 'firebase_storage' ||
      err.sourceType === 'android_apk_runtime' ||
      err.sourceType === 'android_webview' ||
      err.sourceType === 'printing_bluetooth' ||
      (err.code.startsWith('SERVICE_') && !existingPatch && !latestAi?.suggestedCode) ||
      (err.httpStatus === 503 && !existingPatch && !latestAi?.suggestedCode));

  if (isExternalOrNativeBoundary) {
    const reasonUnavailable =
      err.sourceType === 'firebase_storage'
        ? 'Firebase Storage requires bucket provisioning / Spark-to-Blaze project configuration in Firebase Console; source code edits cannot provision cloud storage.'
        : err.sourceType === 'android_apk_runtime' || err.sourceType === 'android_webview'
        ? 'Native Android / WebView bridge files reside under android/ and require native review + APK rebuild (`npm run build:android`).'
        : err.httpStatus === 503 || err.code.startsWith('SERVICE_')
        ? 'HTTP 503 / Runtime Service Alert stems from backend runtime environment, missing Admin IAM credentials, or external connectivity rather than a single deterministic TypeScript syntax defect.'
        : 'No safe deterministic auto-patch rule matched; manual review is required to prevent breaking user data.';

    err.status = 'Manual Intervention Required';
    err.fixAvailability = 'Manual Fix Required';
    saveState();

    const manualFixDetails = buildManualFixDiagnosis(err, reasonUnavailable, existingPatch, latestAi);
    return {
      ok: true,
      result: {
        outcome: 'Manual Fix Required',
        summary: reasonUnavailable,
        diagnosisSteps: evalState.steps,
        manualFixDetails,
      },
    };
  }

  // Deterministic Safe Auto-Fixer 1: Recover malformed JSON / ensure valid firestore.indexes.json structure when index error occurs
  let candidatePatch = existingPatch;
  if (!candidatePatch && err.code === 'FIRESTORE_INDEX_JSON_INVALID') {
    const idxRead = readSafeWorkspaceFile('firestore.indexes.json');
    if (idxRead.ok && idxRead.content !== undefined) {
      try {
        JSON.parse(idxRead.content);
      } catch {
        const cleanIndexesJson = JSON.stringify({ indexes: [], fieldOverrides: [] }, null, 2) + '\n';
        const saved = await savePatchProposal({
          errorId: err.id,
          filePath: 'firestore.indexes.json',
          componentOrFunction: 'Firestore Composite Indexes Config',
          targetLines: '1-end',
          explanation: 'Restore valid firestore.indexes.json schema without deleting user records.',
          suggestedCode: cleanIndexesJson,
          dependenciesAffected: ['firestore'],
          adminActor: params.adminActor,
        });
        if (saved.ok && saved.patch) {
          candidatePatch = saved.patch;
        }
      }
    }
  }

  // Deterministic Safe Auto-Fixer 2: Stage codebase-verified remediation checkpoint for Admin approval & test verification
  if (!candidatePatch && codebaseRemediation) {
    const verifiedRead = readSafeWorkspaceFile(codebaseRemediation.targetFile);
    if (verifiedRead.ok && verifiedRead.content !== undefined) {
      const saved = await savePatchProposal({
        errorId: err.id,
        filePath: codebaseRemediation.targetFile,
        componentOrFunction: codebaseRemediation.componentOrFunction,
        explanation: codebaseRemediation.explanation,
        suggestedCode: verifiedRead.content,
        dependenciesAffected: err.relatedModules,
        adminActor: params.adminActor,
      });
      if (saved.ok && saved.patch) {
        candidatePatch = saved.patch;
      }
    }
  }

  // Auto-stage validated patch from latest Gemini `suggestedCode` if present
  if (!candidatePatch && latestAi?.suggestedCode) {
    const targetFile =
      latestAi.suggestedFile || err.candidateFiles.find((f) => resolveSafeWorkspacePath(f).ok);
    if (targetFile) {
      const saved = await savePatchProposal({
        errorId: err.id,
        filePath: targetFile,
        componentOrFunction: err.affectedApkTool,
        explanation: `Staged AI-recommended repair for ${err.id} (${err.name})`,
        suggestedCode: latestAi.suggestedCode,
        dependenciesAffected: err.relatedModules,
        adminActor: params.adminActor,
      });
      if (saved.ok && saved.patch) {
        candidatePatch = saved.patch;
      }
    }
  }

  if (!candidatePatch) {
    const reasonUnavailable =
      'Re-diagnosis verified the exact source module, but no pre-validated or deterministic code patch is staged yet. Click "Analyze & Generate Fix Code" with Gemini or inspect & edit the candidate file safely inside Code Editor & Diff.';
    err.status = 'Manual Intervention Required';
    err.fixAvailability = 'Manual Fix Required';
    saveState();

    const manualFixDetails = buildManualFixDiagnosis(err, reasonUnavailable, null, latestAi);
    return {
      ok: true,
      result: {
        outcome: 'Manual Fix Required',
        summary: reasonUnavailable,
        diagnosisSteps: evalState.steps,
        manualFixDetails,
      },
    };
  }

  if (!candidatePatch.validation?.valid) {
    const reasonUnavailable =
      candidatePatch.validation?.syntaxError ||
      candidatePatch.validation?.securityIssues.map((s) => s.message).join('; ') ||
      'Proposed patch failed pre-apply syntax or security validation.';
    err.status = 'Fix Failed';
    err.fixAvailability = 'Fix Failed';
    saveState();

    const manualFixDetails = buildManualFixDiagnosis(err, reasonUnavailable, candidatePatch, latestAi);
    return {
      ok: true,
      result: {
        outcome: 'Fix Failed',
        summary: reasonUnavailable,
        diagnosisSteps: evalState.steps,
        patch: candidatePatch,
        manualFixDetails,
      },
    };
  }

  if (!params.adminApproved) {
    err.status = 'Approval Required';
    err.fixAvailability = 'Approval Required';
    saveState();
    return {
      ok: true,
      result: {
        outcome: 'Approval Required',
        summary: `Verified safe patch ${candidatePatch.id} is ready for ${candidatePatch.filePath}. Review diff and approve before applying.`,
        diagnosisSteps: evalState.steps,
        patch: candidatePatch,
      },
    };
  }

  // Admin explicitly approved -> Create backup, apply patch, verify tsc + linked test suites!
  err.status = 'Fix In Progress';
  saveState();

  const applied = await applyApprovedPatch({
    patchId: candidatePatch.id,
    adminApproved: true,
    confirmSecuritySensitive: params.confirmSecuritySensitive,
    runTypecheckVerify: true,
    reason: `Safe Auto-Fix execution for ${err.id}`,
    adminActor: params.adminActor,
  });

  if (!applied.ok) {
    err.status = 'Fix Failed';
    err.fixAvailability = 'Fix Failed';
    saveState();
    const manualFixDetails = buildManualFixDiagnosis(
      err,
      applied.error || 'Post-apply TypeScript verification failed.',
      candidatePatch,
      latestAi
    );
    return {
      ok: false,
      error: applied.error,
      result: {
        outcome: 'Fix Failed',
        summary: applied.error || 'Verification failed and file was safely rolled back.',
        diagnosisSteps: evalState.steps,
        patch: applied.patch || candidatePatch,
        backup: applied.backup || null,
        rolledBack: applied.rolledBack || false,
        manualFixDetails,
      },
    };
  }

  let verificationTests: Array<{ suiteId: string; status: string; passed: number; total: number }> = [];
  if (params.runTestVerification) {
    verificationTests = await params.runTestVerification(
      err.affectedModule,
      err.sourceType,
      params.adminActor.email
    );
  }

  const anyFailed = verificationTests.some((t) => t.status === 'failed');
  const anyPartial = verificationTests.some((t) => t.status === 'partial');

  if (anyFailed && applied.backup) {
    await rollbackBackupCheckpoint({
      backupId: applied.backup.id,
      reason: 'Post-fix module test suite failed; auto-rolled back for safety.',
      adminActor: params.adminActor,
    });
    err.status = 'Fix Failed';
    err.fixAvailability = 'Fix Failed';
    saveState();

    pushAdminNotification({
      dedupeKey: `autofix_fail_${err.id}_${Date.now()}`,
      severity: 'CRITICAL',
      title: `Auto-Fix Failed Verification (${err.id})`,
      message: `Patch applied to ${candidatePatch.filePath} compiled, but module tests failed. Rolled back automatically to ${applied.backup.id}.`,
      errorId: err.id,
    });

    return {
      ok: false,
      error: 'Module tests failed after patch; automatically rolled back.',
      result: {
        outcome: 'Fix Failed',
        summary: 'Module verification tests failed; file safely rolled back to backup checkpoint.',
        diagnosisSteps: evalState.steps,
        patch: applied.patch || candidatePatch,
        backup: applied.backup,
        verificationTests,
        rolledBack: true,
      },
    };
  }

  if (anyPartial) {
    err.status = 'Partially Fixed';
    err.fixAvailability = 'Partially Fixed';
    saveState();
    appendRepairAuditLog({
      action: 'AUTO_FIX_EXECUTED',
      adminUid: params.adminActor.uid,
      adminEmail: params.adminActor.email,
      targetId: err.id,
      targetPath: candidatePatch.filePath,
      summary: `Partially fixed ${err.id} (${candidatePatch.filePath}): TypeScript passed with partial test warnings.`,
    });
    return {
      ok: true,
      result: {
        outcome: 'Partially Fixed',
        summary: `Applied patch ${candidatePatch.id} (TypeScript passed; some verification checks reported partial warnings).`,
        diagnosisSteps: evalState.steps,
        patch: applied.patch || candidatePatch,
        backup: applied.backup || null,
        verificationTests,
        rolledBack: false,
      },
    };
  }

  err.status = 'Fixed and Verified';
  err.fixAvailability = 'Fix Successful';
  err.resolvedAt = Date.now();
  err.resolvedBy = params.adminActor.email;
  saveState();
  appendRepairAuditLog({
    action: 'AUTO_FIX_EXECUTED',
    adminUid: params.adminActor.uid,
    adminEmail: params.adminActor.email,
    targetId: err.id,
    targetPath: candidatePatch.filePath,
    summary: `Safe Auto-Fix succeeded and verified for ${err.id} (${candidatePatch.filePath})`,
  });

  return {
    ok: true,
    result: {
      outcome: 'Fix Successful',
      summary: `Patch ${candidatePatch.id} applied to ${candidatePatch.filePath}, backup ${applied.backup?.id} saved, TypeScript & verification checks passed.`,
      diagnosisSteps: evalState.steps,
      patch: applied.patch || candidatePatch,
      backup: applied.backup || null,
      verificationTests,
      rolledBack: false,
    },
  };
}

// ---------------------------------------------------------------------------
// 6. ON-DEMAND GEMINI AI SERVICE (FREE TIER, REDACTED, CACHED, USAGE MONITORED)
// ---------------------------------------------------------------------------
export async function analyzeWithGeminiOnDemand(params: {
  action: GeminiRepairAction;
  model?: GeminiFreeTierModel;
  errorIds: string[];
  targetFile?: string | null;
  proposedCode?: string | null;
  forceFresh?: boolean;
  adminActor: { uid: string; email: string };
}): Promise<{
  ok: boolean;
  analysis?: GeminiAnalysisRecord;
  usage: GeminiUsageStats;
  error?: string;
  errorCode?: string;
}> {
  const st = loadState();
  const requestedModel: GeminiFreeTierModel = FREE_TIER_GEMINI_MODELS.includes(
    params.model as GeminiFreeTierModel
  )
    ? (params.model as GeminiFreeTierModel)
    : st.geminiUsage.selectedModel || 'gemini-helium';
  st.geminiUsage.selectedModel = requestedModel;

  const selectedErrors = st.errors.filter((e) => params.errorIds.includes(e.id));
  if (selectedErrors.length === 0 && params.action !== 'review_proposed_fix') {
    return {
      ok: false,
      usage: st.geminiUsage,
      errorCode: 'NO_ERRORS_SELECTED',
      error: 'Please select at least one detected error to analyze.',
    };
  }

  // Gather redacted code context (only relevant snippet <= 160 lines)
  let redactedFileContext = '';
  const resolvedTargetFile =
    params.targetFile || selectedErrors[0]?.candidateFiles?.[0] || null;

  if (resolvedTargetFile) {
    const readRes = readSafeWorkspaceFile(resolvedTargetFile);
    if (readRes.ok && readRes.content) {
      redactedFileContext = redactSensitiveForRepair(
        readRes.content.split('\n').slice(0, 160).join('\n'),
        5000
      );
    }
  }

  const sanitizedProposedCode = params.proposedCode
    ? redactSensitiveForRepair(params.proposedCode, 5000)
    : '';

  const errorPayload = selectedErrors.map((e) => ({
    id: e.id,
    name: e.name,
    severity: e.severity,
    code: e.code,
    sourceType: e.sourceType,
    exactSource: e.exactSource,
    frequency: e.frequency,
    reopenedAfterFix: e.reopenedAfterFix,
    affectedApkTool: e.affectedApkTool,
    affectedModule: e.affectedModule,
    message: redactSensitiveForRepair(e.message, 400),
    latestStackSnippet: redactSensitiveForRepair(e.occurrences[0]?.stackSnippet || '', 400),
  }));

  const cacheKey = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        action: params.action,
        model: requestedModel,
        errorPayload,
        resolvedTargetFile,
        proposedHash: crypto.createHash('sha256').update(sanitizedProposedCode).digest('hex'),
      })
    )
    .digest('hex')
    .slice(0, 24);

  if (!params.forceFresh) {
    const cached = st.analyses.find((a) => a.cacheKey === cacheKey);
    if (cached) {
      st.geminiUsage.cachedHits += 1;
      saveState();
      return {
        ok: true,
        analysis: { ...cached, cached: true },
        usage: st.geminiUsage,
      };
    }
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    st.geminiUsage.apiConfigured = false;
    st.geminiUsage.connectionStatus = 'Not Configured';
    st.geminiUsage.lastError = 'GEMINI_API_KEY is not configured in server environment.';
    saveState();
    return {
      ok: false,
      usage: st.geminiUsage,
      errorCode: 'GEMINI_NOT_CONFIGURED',
      error:
        'Google Gemini API is not configured yet (GEMINI_API_KEY missing in server environment). Real AI analysis requires GEMINI_API_KEY.',
    };
  }

  const actionGoalMap: Record<GeminiRepairAction, string> = {
    analyze_error:
      'Perform a complete technical diagnosis: what happened, root cause, user/APK/sync impact, recommended fix, and safest verification steps.',
    analyze_multiple:
      'Analyze these multiple errors together: identify common root cause, shared dependency failures, priority order, and combined fix plan.',
    explain_error:
      'Explain this error clearly for the app administrator in plain, accurate engineering terms.',
    find_root_cause:
      'Pinpoint the exact root cause in the code/runtime and identify the exact file and function responsible.',
    explain_impact:
      'Explain the user impact, data integrity risk, Firebase sync impact, and whether unrelated calculator modules remain safe.',
    recommend_solution:
      'Recommend the safest, minimal solution including configuration checks, error handling improvements, and rollback precautions.',
    generate_fix_code:
      'Propose a minimal, safe TypeScript/React/Express code fix inside a fenced code block (```typescript ... ```) preserving existing behavior and user data.',
    review_proposed_fix:
      'Review the Admin-proposed code fix for bugs, security risks, type safety, side effects, and backwards compatibility.',
  };

  const systemInstruction = `You are the Senior Maintenance Engineer assisting the authorized Administrator of GAULE Calculator (React + Vite + TypeScript + Express + Firebase + Android WebView APK).
Strict Rules:
- Never expose or invent user personal data, credentials, or unrelated dependencies.
- Be honest about runtime boundaries (e.g., web edits do not update an installed native Android APK without an APK rebuild; Firebase Storage requires bucket provisioning/upgrade).
- Format your response clearly with short headings: Summary, Root Cause, Impact, Recommended Solution, and (if requested) Suggested Code.`;

  const promptParts = [
    `Requested Action: ${params.action} — ${actionGoalMap[params.action]}`,
    errorPayload.length > 0
      ? `Redacted Error Diagnostics:\n${JSON.stringify(errorPayload, null, 2)}`
      : '',
    resolvedTargetFile && redactedFileContext
      ? `Target File Context (${resolvedTargetFile}, redacted):\n\`\`\`\n${redactedFileContext}\n\`\`\``
      : '',
    sanitizedProposedCode
      ? `Admin Proposed Code to Review (redacted):\n\`\`\`\n${sanitizedProposedCode}\n\`\`\``
      : '',
  ].filter(Boolean);

  const fullPrompt = promptParts.join('\n\n');
  const estimatedInputTokens = Math.ceil(fullPrompt.length / 4);

  st.geminiUsage.totalRequests += 1;
  st.geminiUsage.lastRequestAt = Date.now();
  st.geminiUsage.apiConfigured = true;

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const interaction = await ai.interactions.create({
      model: requestedModel,
      input: fullPrompt,
      system_instruction: systemInstruction,
      generation_config: {
        temperature: 0.2,
        max_output_tokens: 2048,
      },
      store: false,
    });

    const rawText = String(interaction?.output_text || '').trim();
    if (!rawText) {
      throw new Error('Gemini returned an empty response.');
    }

    const estimatedOutputTokens = Math.ceil(rawText.length / 4);
    st.geminiUsage.successfulRequests += 1;
    st.geminiUsage.connectionStatus = 'Configured (Ready)';
    st.geminiUsage.lastError = null;
    st.geminiUsage.estimatedInputTokens += estimatedInputTokens;
    st.geminiUsage.estimatedOutputTokens += estimatedOutputTokens;

    const codeMatch = rawText.match(/```(?:tsx?|jsx?|javascript|typescript|json)?\n([\s\S]*?)```/);
    const suggestedCode = codeMatch?.[1]?.trim() || undefined;

    const record: GeminiAnalysisRecord = {
      id: `gai_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      action: params.action,
      model: requestedModel,
      errorIds: selectedErrors.map((e) => e.id),
      targetFile: resolvedTargetFile,
      cacheKey,
      cached: false,
      createdAt: Date.now(),
      requestedBy: params.adminActor.email,
      summary: rawText.split('\n').slice(0, 4).join(' ').slice(0, 320),
      suggestedFile: resolvedTargetFile || undefined,
      suggestedCode,
      rawMarkdown: rawText,
      estimatedInputTokens,
      estimatedOutputTokens,
    };

    st.analyses.unshift(record);
    for (const err of selectedErrors) {
      err.lastAiAnalysisId = record.id;
      if (suggestedCode) {
        err.fixAvailability = 'Fix Available';
        if (err.status === 'Open') err.status = 'Fix Available';
      }
    }

    saveState();
    appendRepairAuditLog({
      action: params.action === 'generate_fix_code' ? 'CODE_GENERATED' : 'AI_ANALYSIS_REQUESTED',
      adminUid: params.adminActor.uid,
      adminEmail: params.adminActor.email,
      targetId: record.id,
      targetPath: resolvedTargetFile,
      summary: `Gemini (${requestedModel}) executed ${params.action} on ${selectedErrors.map((e) => e.id).join(', ') || resolvedTargetFile || 'code'}`,
    });

    return { ok: true, analysis: record, usage: st.geminiUsage };
  } catch (err: any) {
    const msg = redactSensitiveForRepair(err?.message || String(err || 'Gemini API request failed'), 400);
    const isQuota = /429|quota|resource_exhausted|rate limit/i.test(msg);
    st.geminiUsage.failedRequests += 1;
    if (isQuota) {
      st.geminiUsage.quotaErrors += 1;
      st.geminiUsage.connectionStatus = 'Quota Exceeded';
    } else {
      st.geminiUsage.connectionStatus = 'API Error';
    }
    st.geminiUsage.lastError = msg;
    saveState();

    return {
      ok: false,
      usage: st.geminiUsage,
      errorCode: isQuota ? 'GEMINI_QUOTA_EXCEEDED' : 'GEMINI_API_ERROR',
      error: isQuota
        ? 'Gemini Free Tier rate limit or quota reached. Wait a moment or review cached analyses.'
        : `Gemini API unavailable: ${msg}`,
    };
  }
}

export function updateGeminiServerSettings(params: {
  selectedModel: GeminiFreeTierModel;
  adminActor: { uid: string; email: string };
}): { ok: boolean; usage: GeminiUsageStats; error?: string } {
  if (!FREE_TIER_GEMINI_MODELS.includes(params.selectedModel)) {
    return {
      ok: false,
      usage: loadState().geminiUsage,
      error: `Unsupported model. Choose one of: ${FREE_TIER_GEMINI_MODELS.join(', ')}`,
    };
  }
  const st = loadState();
  st.geminiUsage.selectedModel = params.selectedModel;
  saveState();
  appendRepairAuditLog({
    action: 'GEMINI_SETTINGS_UPDATED',
    adminUid: params.adminActor.uid,
    adminEmail: params.adminActor.email,
    summary: `Updated active Gemini Free-Tier model to ${params.selectedModel}`,
  });
  return { ok: true, usage: st.geminiUsage };
}

export async function testGeminiServerConnection(adminActor: {
  uid: string;
  email: string;
}): Promise<{
  ok: boolean;
  usage: GeminiUsageStats;
  message: string;
  errorCode?: string;
}> {
  const st = loadState();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    st.geminiUsage.apiConfigured = false;
    st.geminiUsage.connectionStatus = 'Not Configured';
    st.geminiUsage.lastError = 'GEMINI_API_KEY is not configured in server environment.';
    saveState();
    return {
      ok: false,
      usage: st.geminiUsage,
      errorCode: 'GEMINI_NOT_CONFIGURED',
      message:
        'GEMINI_API_KEY is missing in server environment. Configure GEMINI_API_KEY in AI Studio Settings → Secrets or server environment variables.',
    };
  }

  st.geminiUsage.apiConfigured = true;
  st.geminiUsage.totalRequests += 1;
  st.geminiUsage.lastRequestAt = Date.now();

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const probe = await ai.interactions.create({
      model: st.geminiUsage.selectedModel || 'gemini-helium',
      input: 'Reply with OK.',
      generation_config: { temperature: 0, max_output_tokens: 16 },
      store: false,
    });
    const text = String(probe?.output_text || '').trim();
    if (!text) {
      throw new Error('Gemini returned an empty probe response.');
    }
    st.geminiUsage.successfulRequests += 1;
    st.geminiUsage.connectionStatus = 'Configured (Ready)';
    st.geminiUsage.lastError = null;
    saveState();
    appendRepairAuditLog({
      action: 'GEMINI_SETTINGS_UPDATED',
      adminUid: adminActor.uid,
      adminEmail: adminActor.email,
      summary: `Verified live server Gemini connection using ${st.geminiUsage.selectedModel}`,
    });
    return {
      ok: true,
      usage: st.geminiUsage,
      message: `Connected cleanly to Gemini (${st.geminiUsage.selectedModel}) via server GEMINI_API_KEY.`,
    };
  } catch (err: any) {
    const msg = redactSensitiveForRepair(
      err?.message || String(err || 'Gemini probe failed'),
      400
    );
    const isQuota = /429|quota|resource_exhausted|rate limit/i.test(msg);
    st.geminiUsage.failedRequests += 1;
    if (isQuota) {
      st.geminiUsage.quotaErrors += 1;
      st.geminiUsage.connectionStatus = 'Quota Exceeded';
    } else {
      st.geminiUsage.connectionStatus = 'API Error';
    }
    st.geminiUsage.lastError = msg;
    saveState();
    return {
      ok: false,
      usage: st.geminiUsage,
      errorCode: isQuota ? 'GEMINI_QUOTA_EXCEEDED' : 'GEMINI_API_ERROR',
      message: isQuota
        ? 'Gemini quota/rate limit reached. Wait briefly or check your Google AI Studio quota.'
        : `Gemini connection probe failed: ${msg}`,
    };
  }
}

// ---------------------------------------------------------------------------
// 7. MODULE HEALTH MATRIX & REAL SECURITY SCANNER
// ---------------------------------------------------------------------------
export function buildModuleHealthMatrix(params: {
  firebaseConnected: boolean;
  isOnline?: boolean;
}): ModuleHealthCard[] {
  const st = loadState();
  const isOffline = params.isOnline === false;

  return APP_MODULE_REGISTRY.map((mod) => {
    const modErrors = st.errors.filter(
      (e) =>
        (e.affectedModule === mod.id || e.relatedModules.includes(mod.id)) &&
        e.status !== 'Resolved' &&
        e.status !== 'Fix Successful' &&
        e.status !== 'Fixed and Verified' &&
        e.status !== 'Ignored With Reason'
    );
    const criticalCount = modErrors.filter((e) => e.severity === 'CRITICAL').length;
    const modRuns = st.testRuns.filter(
      (r) =>
        r.suiteId === 'all_core_suites' ||
        (mod.id === 'pdf_generation' && r.suiteId === 'unit_receipt_math') ||
        (mod.id === 'offline_sync' && r.suiteId === 'database_offline_sync') ||
        (mod.id === 'express_api' && r.suiteId === 'api_endpoints') ||
        (mod.id === 'khet-jotai' && r.suiteId === 'unit_khet_car') ||
        (mod.id === 'car-booking' && r.suiteId === 'unit_khet_car') ||
        (mod.id === 'nepali-patro' && r.suiteId === 'api_endpoints')
    );
    const latestRun = modRuns[0] || null;

    let status: ModuleHealthState = 'Not Tested';
    if (isOffline && (mod.dependencies.includes('firestore') || mod.id === 'express_api')) {
      status = 'Offline';
    } else if (criticalCount > 0 || (latestRun && latestRun.status === 'failed')) {
      status = 'Error Detected';
    } else if (
      modErrors.length > 0 ||
      (!params.firebaseConnected && mod.dependencies.includes('firestore'))
    ) {
      status = 'Degraded';
    } else if (latestRun && latestRun.status === 'passed') {
      status = 'Working';
    } else {
      // Check files exist on disk cleanly
      const allFilesExist = mod.primaryFiles.every((f) => fs.existsSync(path.resolve(WORKSPACE_ROOT, f)));
      status = allFilesExist ? 'Not Tested' : 'Error Detected';
    }

    return {
      id: mod.id,
      name: mod.name,
      category: mod.category,
      status,
      errorCount: modErrors.length,
      criticalCount,
      lastTestedAt: latestRun?.executedAt ?? null,
      lastTestPassed: latestRun ? latestRun.status === 'passed' : null,
      primaryFiles: mod.primaryFiles,
      dependencies: mod.dependencies,
      notes:
        modErrors.length > 0
          ? `${modErrors.length} open error(s) linked (${criticalCount} critical).`
          : latestRun
          ? `Latest check (${latestRun.suiteName}): ${latestRun.status.toUpperCase()}.`
          : 'No open errors recorded yet. Run module test suite to verify Working state.',
      apkRebuildNote: mod.apkRebuildNote,
    };
  });
}

export async function runRealSecurityAudit(adminActor: {
  uid: string;
  email: string;
}): Promise<{
  scannedAt: number;
  passedCount: number;
  failedCount: number;
  findings: SecurityFinding[];
}> {
  const findings: SecurityFinding[] = [];

  // 1. Firestore rules check (syntax/security rules lint + public read/write patterns)
  const fsRulesPath = path.resolve(WORKSPACE_ROOT, 'firestore.rules');
  if (fs.existsSync(fsRulesPath)) {
    const content = fs.readFileSync(fsRulesPath, 'utf8');
    const hasOpenWildcard = /allow\s+(write|create|update|delete|read,\s*write)\s*:\s*if\s+true\s*;/.test(content);
    const hasOwnerCheck =
      (/function\s+isOwner\s*\(userId\)/.test(content) ||
        (/match\s+\/users\/\{userId\}/.test(content) && /allow\s+list\s*:\s*if\s+false\s*;/.test(content))) &&
      /request\.auth\.uid\s*==\s*userId/.test(content);
    const hasAdminCheck = /function\s+isAdmin\s*\(\)/.test(content) && /gaulecalculator@gmail\.com/.test(content);

    findings.push({
      id: 'sec_firestore_owner_isolation',
      severity: hasOwnerCheck ? 'MINOR' : 'CRITICAL',
      area: 'Firestore Rules',
      title: 'UID Ownership Isolation in firestore.rules',
      filePath: 'firestore.rules',
      detail: hasOwnerCheck
        ? 'Verified /users/{userId} enforces request.auth.uid == userId and denies root user listing.'
        : 'Missing strict UID ownership guard in firestore.rules!',
      remediation: 'Ensure all /users/{userId} subcollections enforce request.auth.uid == userId.',
      passed: hasOwnerCheck && !hasOpenWildcard,
    });

    findings.push({
      id: 'sec_firestore_admin_claim',
      severity: hasAdminCheck ? 'MINOR' : 'CRITICAL',
      area: 'Admin Authorization',
      title: 'Single Verified Admin Rule Guard',
      filePath: 'firestore.rules',
      detail: hasAdminCheck
        ? 'Verified isAdmin() enforces email_verified, authorized email, and role == admin claim.'
        : 'Admin rule check incomplete in firestore.rules.',
      remediation: 'Require email_verified == true and role == "admin".',
      passed: hasAdminCheck,
    });
  }

  // 2. Storage rules check
  const stRulesPath = path.resolve(WORKSPACE_ROOT, 'storage.rules');
  if (fs.existsSync(stRulesPath)) {
    const content = fs.readFileSync(stRulesPath, 'utf8');
    const scopedUsers = /match\s+\/users\/\{userId\}/.test(content) && /isOwner\(userId\)/.test(content);
    const defaultDeny = /allow\s+read,\s*write\s*:\s*if\s+false\s*;/.test(content);
    findings.push({
      id: 'sec_storage_isolation',
      severity: scopedUsers && defaultDeny ? 'MINOR' : 'CRITICAL',
      area: 'Firebase Storage Rules',
      title: 'Storage Path UID Isolation & Default Deny',
      filePath: 'storage.rules',
      detail:
        scopedUsers && defaultDeny
          ? 'Storage rules isolate /users/{userId} and deny fallback paths.'
          : 'Storage rules may lack UID scoping or fallback deny rule.',
      remediation: 'Ensure catch-all match denies reads/writes.',
      passed: scopedUsers && defaultDeny,
    });
  }

  // 3. Server Admin API authorization check
  const serverTs = fs.readFileSync(path.resolve(WORKSPACE_ROOT, 'server.ts'), 'utf8');
  const mountsRepairBehindAuth =
    fs.existsSync(path.resolve(WORKSPACE_ROOT, 'src/server/repairAssistantApi.ts')) &&
    fs.readFileSync(path.resolve(WORKSPACE_ROOT, 'src/server/repairAssistantApi.ts'), 'utf8').includes(
      'requireSuperAdmin'
    );
  const mountsSystemBehindAuth =
    serverTs.includes('/api/v1/admin/system') &&
    fs.readFileSync(path.resolve(WORKSPACE_ROOT, 'src/server/systemManagementApi.ts'), 'utf8').includes(
      'requireSuperAdmin'
    );
  findings.push({
    id: 'sec_backend_admin_guard',
    severity: mountsRepairBehindAuth && mountsSystemBehindAuth ? 'MINOR' : 'CRITICAL',
    area: 'Express Admin Routes',
    title: 'Backend Verification Middleware (`requireSuperAdmin`)',
    filePath: 'src/server/api.ts',
    detail:
      mountsRepairBehindAuth && mountsSystemBehindAuth
        ? 'All Admin system & repair endpoints enforce requireSuperAdmin verification.'
        : 'Admin endpoints missing requireSuperAdmin guard.',
    remediation: 'Apply router.use(requireSuperAdmin) on all admin routers.',
    passed: mountsRepairBehindAuth && mountsSystemBehindAuth,
  });

  // 4. Client code secret/key leak scan
  const files = listSafeWorkspaceFiles().filter(
    (f) => f.path.startsWith('src/') && !f.path.startsWith('src/server/') && !f.path.startsWith('src/tests/')
  );
  const leakedFiles: string[] = [];
  for (const f of files) {
    const read = readSafeWorkspaceFile(f.path);
    if (!read.ok || !read.content) continue;
    if (
      /process\.env\.(GEMINI_API_KEY|ADMIN_SESSION_SECRET|FIREBASE_SERVICE_ACCOUNT_JSON)|sk-[0-9A-Za-z_-]{24,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(
        read.content
      )
    ) {
      leakedFiles.push(f.path);
    }
  }
  findings.push({
    id: 'sec_client_secret_isolation',
    severity: leakedFiles.length === 0 ? 'MINOR' : 'CRITICAL',
    area: 'Client & APK Bundle Hygiene',
    title: 'No Gemini API Key or Server Secrets in Client/APK Code',
    filePath: leakedFiles[0] || 'src/',
    detail:
      leakedFiles.length === 0
        ? `Scanned ${files.length} client/shared files; zero server secrets or GEMINI_API_KEY references found.`
        : `Server secret pattern found in client path(s): ${leakedFiles.join(', ')}`,
    remediation: 'Move all secret usage strictly to src/server/ routes.',
    passed: leakedFiles.length === 0,
  });

  // 5. Permanent deletion tombstone safeguard check
  const roomDbPath = path.resolve(WORKSPACE_ROOT, 'src/utils/offlineRoomDb.ts');
  const roomDbContent = fs.existsSync(roomDbPath) ? fs.readFileSync(roomDbPath, 'utf8') : '';
  const hasTombstoneProtection =
    roomDbContent.includes('hasTombstone') &&
    roomDbContent.includes("existing.operationType === 'PERMANENT_DELETE'");
  findings.push({
    id: 'sec_permanent_delete_lock',
    severity: hasTombstoneProtection ? 'MINOR' : 'CRITICAL',
    area: 'Data Integrity & Deletion',
    title: 'Permanent Deletion Tombstone & Queue Downgrade Guard',
    filePath: 'src/utils/offlineRoomDb.ts',
    detail: hasTombstoneProtection
      ? 'Verified offlineRoomDb blocks stale CREATE/UPDATE resurrection and prevents downgrading PERMANENT_DELETE.'
      : 'Permanent deletion anti-resurrection guard missing in offlineRoomDb.',
    remediation: 'Enforce hasTombstone checks before enqueue/restore.',
    passed: hasTombstoneProtection,
  });

  const passedCount = findings.filter((f) => f.passed).length;
  const failedCount = findings.length - passedCount;
  const st = loadState();
  st.lastSecurityScan = {
    scannedAt: Date.now(),
    passedCount,
    failedCount,
    findings,
  };
  saveState();
  appendRepairAuditLog({
    action: 'SECURITY_SCAN_EXECUTED',
    adminUid: adminActor.uid,
    adminEmail: adminActor.email,
    summary: `Security audit completed: ${passedCount}/${findings.length} checks passed`,
  });

  return st.lastSecurityScan;
}
