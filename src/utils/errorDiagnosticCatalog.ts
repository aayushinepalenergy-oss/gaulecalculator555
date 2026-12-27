/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — DETERMINISTIC RULE-BASED ERROR DIAGNOSTICS CATALOG
 *
 * Produces clear, structured, actionable engineering diagnostics for the Admin Panel
 * without any external AI dependency:
 *  1. Exact Tool / Module affected
 *  2. Exact Source File(s) or Endpoint location
 *  3. Plain-language Root Cause explanation
 *  4. Concrete Step-by-Step Code / Config Fix instructions
 *  5. Clear Risk / Problem Warning if left unfixed
 */

export interface ErrorDiagnosticReport {
  toolId: string;
  affectedTool: string;
  codeLocation: string;
  plainProblem: string;
  howToFixInCode: string[];
  riskIfUnfixed: string;
  quickCheckSteps: string[];
}

export interface DiagnosticInput {
  category?: string;
  appCategory?: string;
  severity?: string;
  code?: string;
  message?: string;
  source?: string;
  platform?: string;
  endpointPath?: string;
  method?: string;
  httpStatus?: number | null;
  moduleHint?: string;
  toolHint?: string;
  stackSnippet?: string;
}

interface ToolMatchRule {
  toolId: string;
  affectedTool: string;
  codeLocation: string;
  pattern: RegExp;
}

const TOOL_MATCH_RULES: ToolMatchRule[] = [
  {
    toolId: 'doodh',
    affectedTool: 'Doodh Calculator & Dairy Hisab',
    codeLocation: 'src/components/DoodhCalculator.tsx & src/utils/milkManagement.ts',
    pattern: /\b(doodh|milk|dairy|fat|snf|litter|litre)\b/i,
  },
  {
    toolId: 'byaj',
    affectedTool: 'Byaj (Interest) Calculator & Khata',
    codeLocation: 'src/components/ByajCalculator.tsx & src/utils/storage.ts',
    pattern: /\b(byaj|interest|compound|simple.?interest|byajledger)\b/i,
  },
  {
    toolId: 'invoice_maker',
    affectedTool: 'Hamro Pasal / Invoice Maker',
    codeLocation: 'src/hamroPasal/PasalMainView.tsx & src/hamroPasal/storage/pasalStorage.ts',
    pattern: /\b(pasal|hamropasal|invoice|pos|billing|receipt)\b/i,
  },
  {
    toolId: 'smart-khata',
    affectedTool: 'Smart Khata / Udhar Khata',
    codeLocation: 'src/views/UdharKhataView.tsx & src/views/NotebookView.tsx',
    pattern: /\b(khata|udhar|customer.?ledger|shared.?hisab)\b/i,
  },
  {
    toolId: 'khet-jotai',
    affectedTool: 'Khet Jotai & Tractor Hisab',
    codeLocation: 'src/components/KhetJotaiCalculator.tsx & src/components/TractorHisabCalculator.tsx',
    pattern: /\b(khet|jotai|tractor|kattha|bigha|ropani|aana)\b/i,
  },
  {
    toolId: 'car-booking',
    affectedTool: 'Car Booking & Vehicle Manager',
    codeLocation: 'src/components/CarBookingManager.tsx',
    pattern: /\b(car.?booking|vehicle|trip.?manager)\b/i,
  },
  {
    toolId: 'gold-silver',
    affectedTool: 'Gold & Silver (Sun-Chandi) Calculator',
    codeLocation: 'src/components/GoldSilverCalculator.tsx & src/utils/goldSilverRates.ts',
    pattern: /\b(gold|silver|tola|lal|chandi|sun)\b/i,
  },
  {
    toolId: 'nepali-patro',
    affectedTool: 'Nepali Patro & BS/AD Date Converter',
    codeLocation: 'src/utils/nepaliCalendar.ts & src/components/NepaliBSDatePicker.tsx',
    pattern: /\b(patro|panchang|hora|bikram|bs.?date|calendar)\b/i,
  },
  {
    toolId: 'ram-naam-jaap',
    affectedTool: 'Ram Naam Jaap Counter',
    codeLocation: 'src/components/RamNaamJaapCounter.tsx',
    pattern: /\b(jaap|ram.?naam|radhe)\b/i,
  },
  {
    toolId: 'qr-tools',
    affectedTool: 'QR Generator & Scanner',
    codeLocation: 'src/components/tools/QrGeneratorTool.tsx & src/components/tools/QrScannerTool.tsx',
    pattern: /\b(qr|jsqr|qrcode|scanner)\b/i,
  },
  {
    toolId: 'pdf_generation',
    affectedTool: 'PDF Bill & Report Export Engine',
    codeLocation: 'src/utils/pdfGenerator.ts & src/components/common/ReceiptModal.tsx',
    pattern: /\b(pdf|jspdf|autotable|html2canvas)\b/i,
  },
  {
    toolId: 'printing_bluetooth',
    affectedTool: 'Thermal Bluetooth Printer Bridge',
    codeLocation: 'src/utils/androidBridge.ts & android/.../BluetoothPrinterBridge',
    pattern: /\b(bluetooth|printer|rfcomm|esc\/pos|thermal)\b/i,
  },
  {
    toolId: 'recycle_bin',
    affectedTool: 'Recycle Bin & Tombstone Recovery',
    codeLocation: 'src/utils/recycleBinEngine.ts & src/views/RecycleBinView.tsx',
    pattern: /\b(recycle|tombstone|permanently.?delete)\b/i,
  },
  {
    toolId: 'local_db',
    affectedTool: 'Offline Room / IndexedDB Storage',
    codeLocation: 'src/utils/offlineRoomDb.ts & src/utils/storage.ts',
    pattern: /\b(offline.?room|indexeddb|sqlite|quotaexceeded|local_storage)\b/i,
  },
  {
    toolId: 'offline_sync',
    affectedTool: 'Offline-to-Cloud Sync Engine',
    codeLocation: 'src/firebase/syncEngine.ts & src/utils/firestoreSanitizer.ts',
    pattern: /\b(syncengine|sync_queue|pending.?queue|cloud.?sync)\b/i,
  },
  {
    toolId: 'service_worker',
    affectedTool: 'PWA Service Worker & Offline Cache',
    codeLocation: 'vite.config.ts (VitePWA) & src/main.tsx',
    pattern: /\b(service.?worker|workbox|sw\.js)\b/i,
  },
];

function detectEndpointLocation(endpointPath: string): {
  toolId: string;
  affectedTool: string;
  codeLocation: string;
} | null {
  const p = endpointPath.toLowerCase();
  if (!p) return null;
  if (p.startsWith('/api/v1/admin/users') || p.startsWith('/api/v1/admin/notifications')) {
    return {
      toolId: 'admin_users_api',
      affectedTool: 'Admin User Accounts & Blue Tick API',
      codeLocation: 'src/server/userAccountsAdminApi.ts & src/utils/userGovernanceClient.ts',
    };
  }
  if (p.startsWith('/api/v1/account')) {
    return {
      toolId: 'account_heartbeat_api',
      affectedTool: 'User Account Heartbeat & Blue Tick Sync API',
      codeLocation: 'src/server/userAccountsAdminApi.ts (/api/v1/account/*) & src/utils/authManager.ts',
    };
  }
  if (p.startsWith('/api/v1/admin/system')) {
    return {
      toolId: 'admin_system_api',
      affectedTool: 'Admin System Monitoring API',
      codeLocation: 'src/server/systemManagementApi.ts & src/components/admin/SystemManagementTab.tsx',
    };
  }
  if (p.startsWith('/api/v1/admin/feedback') || p.startsWith('/api/v1/feedback')) {
    return {
      toolId: 'feedback_api',
      affectedTool: 'Help & Feedback System',
      codeLocation: 'src/server/feedbackApi.ts & src/components/admin/FeedbackManagementTab.tsx',
    };
  }
  if (p.startsWith('/api/v1/shared-hisab')) {
    return {
      toolId: 'smart-khata',
      affectedTool: 'Shared Hisab Cloud Link API',
      codeLocation: 'src/server/sharedHisabApi.ts & src/views/SharedHisabView.tsx',
    };
  }
  if (p.startsWith('/api/v1/calendar')) {
    return {
      toolId: 'nepali-patro',
      affectedTool: 'Nepali Calendar REST API',
      codeLocation: 'src/server/api.ts (/api/v1/calendar/*) & src/utils/nepaliCalendar.ts',
    };
  }
  if (p.startsWith('/api/v1/admin')) {
    return {
      toolId: 'admin_core_api',
      affectedTool: 'Admin Auth & Config API',
      codeLocation: 'src/server/api.ts & src/utils/adminRoleManager.ts',
    };
  }
  if (p.startsWith('/api/v1/telemetry')) {
    return {
      toolId: 'telemetry_api',
      affectedTool: 'Error & Performance Telemetry API',
      codeLocation: 'src/server/systemManagementApi.ts (/api/v1/telemetry/*) & src/utils/errorSystem.ts',
    };
  }
  return {
    toolId: 'express_api',
    affectedTool: `Express API (${endpointPath})`,
    codeLocation: 'server.ts & src/server/*',
  };
}

function resolveAffectedTool(input: DiagnosticInput): {
  toolId: string;
  affectedTool: string;
  codeLocation: string;
} {
  const endpointInfo = input.endpointPath ? detectEndpointLocation(input.endpointPath) : null;
  const hay = [
    input.toolHint,
    input.moduleHint,
    input.source,
    input.message,
    input.stackSnippet,
    input.endpointPath,
  ]
    .filter(Boolean)
    .join(' ');

  for (const rule of TOOL_MATCH_RULES) {
    if (
      (input.moduleHint && input.moduleHint.toLowerCase() === rule.toolId) ||
      rule.pattern.test(hay)
    ) {
      return {
        toolId: rule.toolId,
        affectedTool: input.toolHint && input.toolHint.trim().length > 2 ? input.toolHint : rule.affectedTool,
        codeLocation: endpointInfo ? `${rule.codeLocation} <-> ${endpointInfo.codeLocation}` : rule.codeLocation,
      };
    }
  }

  if (endpointInfo) {
    return endpointInfo;
  }

  if (input.moduleHint === 'react_ui' || /react_error_boundary|react_render/i.test(hay)) {
    return {
      toolId: 'react_ui',
      affectedTool: 'App UI Screen / Component Render',
      codeLocation: 'src/components/ErrorBoundary.tsx & src/App.tsx',
    };
  }

  const cat = String(input.category || '').toLowerCase();
  if (cat === 'auth') {
    return {
      toolId: 'auth_login',
      affectedTool: 'Google Sign-In & Session Auth',
      codeLocation: 'src/utils/authManager.ts & src/firebase/config.ts',
    };
  }
  if (cat === 'firebase' || cat === 'database') {
    return {
      toolId: 'firestore_cloud',
      affectedTool: 'Cloud Firestore Sync & Queries',
      codeLocation: 'src/firebase/syncEngine.ts & firestore.rules',
    };
  }
  if (cat === 'storage') {
    return {
      toolId: 'local_db',
      affectedTool: 'Device Local Storage / Room DB',
      codeLocation: 'src/utils/offlineRoomDb.ts & src/utils/storage.ts',
    };
  }

  return {
    toolId: input.moduleHint || 'core_app',
    affectedTool: input.toolHint || 'GAULE Calculator Core App',
    codeLocation: input.source ? `Source: ${input.source} (src/App.tsx / src/utils/)` : 'src/App.tsx',
  };
}

export function analyzeSystemError(input: DiagnosticInput): ErrorDiagnosticReport {
  const tool = resolveAffectedTool(input);
  const code = String(input.code || 'UNKNOWN').trim();
  const message = String(input.message || '').trim();
  const lower = `${code} ${message} ${input.stackSnippet || ''} ${input.source || ''}`.toLowerCase();
  const httpStatus = typeof input.httpStatus === 'number' ? input.httpStatus : null;

  // 1. Missing Firestore composite index
  if (lower.includes('failed-precondition') || lower.includes('requires an index')) {
    return {
      ...tool,
      codeLocation: `${tool.codeLocation} + firestore.indexes.json`,
      plainProblem: `${tool.affectedTool} me Firestore query ke liye composite index missing hai (${code}).`,
      howToFixInCode: [
        'firestore.indexes.json file kholen aur jis collection par orderBy + where query chal rahi hai uska composite index add karein.',
        'Terminal me `firebase deploy --only firestore:indexes` run karein aur index status "Enabled" hone tak wait karein.',
        'Admin Panel -> System Management -> DB Indexes tab me missing collections check karein.',
      ],
      riskIfUnfixed:
        'Agar fix nahi kiya to users ko cloud records load karne, history filter karne, ya Admin overview list kholne me query fail hogi.',
      quickCheckSteps: [
        'DB Indexes tab me jaakar check karein ki runtimeMissingIndexErrors = 0 ho.',
        `Affected module (${tool.affectedTool}) ko reload karke verify karein.`,
      ],
    };
  }

  // 2. Firestore / Storage Permission Denied
  if (
    lower.includes('permission-denied') ||
    lower.includes('permission_denied') ||
    lower.includes('insufficient permissions')
  ) {
    return {
      ...tool,
      codeLocation: `${tool.codeLocation} + firestore.rules`,
      plainProblem: `${tool.affectedTool} ko Firestore data read/write karne ki permission nahi mili (${code}).`,
      howToFixInCode: [
        'firestore.rules me collection path check karein (ensure `request.auth != null` aur `request.auth.uid == userId` rule match karta ho).',
        'Check karein ki user ka payload `firestore.rules` ke schema keys validation (allowed fields) se match karta hai.',
        'Agar yeh Admin action hai to verify karein ki caller `gaulecalculator@gmail.com` aur custom claim `role: "admin"` present hai.',
      ],
      riskIfUnfixed:
        'Nahi to users ka cloud backup/sync, Blue Tick update, ya Khata record save nahi ho payega aur error bar-bar aayega.',
      quickCheckSteps: [
        'Command `npx eslint firestore.rules` run karke syntax & security rule lint verify karein.',
        'Firestore Rules deploy karein: `firebase deploy --only firestore:rules`.',
      ],
    };
  }

  // 3. HTTP 503 (Admin IAM or upstream dependency unavailable)
  if (httpStatus === 503 || code === 'HTTP_503' || lower.includes('admin_iam_unavailable')) {
    return {
      ...tool,
      codeLocation: `${tool.codeLocation} + src/server/api.ts`,
      plainProblem: `${tool.affectedTool} par server HTTP 503 (Service/IAM Unavailable) de raha hai.`,
      howToFixInCode: [
        'Check karein ki server runtime me `FIREBASE_SERVICE_ACCOUNT_JSON` ya ADC credentials ko Firestore IAM role (`roles/datastore.user`) mila hai ya nahi.',
        'Confirm karein ki client fallback (`userGovernanceClient.ts`) enabled hai taaki Admin browser session se rule-verified Firestore write ho sake.',
        'Agar custom service (Redis / Cloud Functions) connected hai to System Health tab me uska endpoint URL verify karein.',
      ],
      riskIfUnfixed:
        'Agar fix nahi kiya to server-side Admin directory sync ya cloud probe requests fail hongi aur Health Dashboard WARNING/ERROR dikhayega.',
      quickCheckSteps: [
        'GET /api/health aur Admin -> System -> Health Check run karein.',
        'Service account IAM permissions aur `.env` variables verify karein.',
      ],
    };
  }

  // 4. HTTP 401 / 403 Express Auth / Token Rejected
  if (httpStatus === 401 || httpStatus === 403 || code === 'HTTP_401' || code === 'HTTP_403') {
    const endpointHint = input.endpointPath || '/api/v1/...';
    return {
      ...tool,
      codeLocation: `${tool.codeLocation} + src/server/api.ts (requireSuperAdmin)`,
      plainProblem: `Endpoint ${endpointHint} ne unauthorized/expired token reject kiya (${code}).`,
      howToFixInCode: [
        'Client side me verify karein ki fetch call `Authorization: Bearer <freshFirebaseIdToken>` header bhej rahi hai (`adminRoleManager.getFreshAdminAuthToken()`).',
        'Agar token purana ho gaya hai to user/admin se dobara Google Sign-In refresh karwayein (`getIdToken(true)`).',
        'Agar yeh background heartbeat ya public endpoint hai to check karein ki guest session accidentally protected API ko call to nahi kar raha.',
      ],
      riskIfUnfixed:
        'Nahi to Admin actions (Blue Tick, Account Status, System Settings) ya authenticated sync requests block hoti rahengi.',
      quickCheckSteps: [
        'Network tab me check karein ki Authorization header present aur non-empty hai.',
        'Confirm karein ki non-admin users ko admin routes par 401/403 hi milna chahiye (security guardrail).',
      ],
    };
  }

  // 5. HTTP 404 Route Not Found
  if (httpStatus === 404 || code === 'HTTP_404') {
    return {
      ...tool,
      codeLocation: `${tool.codeLocation} + server.ts`,
      plainProblem: `Frontend ya client ne aisa API route call kiya jo server par mount nahi hai (${input.endpointPath || message}).`,
      howToFixInCode: [
        'server.ts me verify karein ki `app.use("/api/v1/...", router)` sahi prefix par mounted hai.',
        'Frontend fetch URL aur backend Express route path ki spelling match karein.',
        'Agar yeh purana/removed endpoint tha to frontend code se us fetch call ko hata dein.',
      ],
      riskIfUnfixed:
        'Nahi to jis feature ya button se yeh API call ho rahi hai woh kaam nahi karega aur blank/broken result dikhega.',
      quickCheckSteps: [
        'server.ts me route registrations inspect karein.',
        'Browser Network tab me 404 URL dekhkar client caller file update karein.',
      ],
    };
  }

  // 6. HTTP 500 / 502 / 504 Server Crash or Timeout
  if (
    (httpStatus !== null && httpStatus >= 500) ||
    code === 'HTTP_500' ||
    code === 'HTTP_502' ||
    code === 'HTTP_504'
  ) {
    return {
      ...tool,
      codeLocation: `${tool.codeLocation}`,
      plainProblem: `${tool.affectedTool} ke backend route me unexpected exception ya timeout aaya (${code}).`,
      howToFixInCode: [
        `Route handler (${tool.codeLocation}) me input validation (` + '`req.body`' + `/query params) aur null checks add karein.`,
        'Async Firestore/fetch calls ko try/catch aur AbortController timeout ke andar wrap karein.',
        'Server logs me matching timestamp ka exact stack trace check karke unhandled rejection fix karein.',
      ],
      riskIfUnfixed:
        'Nahi to server request crash hogi, data save nahi hoga, aur users ko "Service unavailable" error dikhega.',
      quickCheckSteps: [
        'Same API endpoint par valid aur edge-case payload bhejkar 200 OK response confirm karein.',
        'Admin -> Performance tab me 5xx count zero hone tak monitor karein.',
      ],
    };
  }

  // 7. HTTP 429 Rate Limit
  if (httpStatus === 429 || code === 'HTTP_429') {
    return {
      ...tool,
      codeLocation: `${tool.codeLocation}`,
      plainProblem: `${tool.affectedTool} se short time me bahut zyada API requests bheji gayi (${code}).`,
      howToFixInCode: [
        'Client component ke `useEffect` dependency array ko check karein ki kahin infinite re-render/fetch loop to nahi chal raha.',
        'Error reporting / polling me debounce ya cooldown timer add karein (jaise `errorSystem.ts` me 15s dedupe).',
      ],
      riskIfUnfixed:
        'Nahi to legitimate requests temporarily block ho jayengi aur server par unnecessary load badhega.',
      quickCheckSteps: [
        'Network tab me dekhein kaunsi API second me bar-bar call ho rahi hai.',
        'useEffect dependencies aur interval cleanup fix karein.',
      ],
    };
  }

  // 8. PDF Export Failures
  if (tool.toolId === 'pdf_generation' || input.appCategory === 'pdf_generation_failed') {
    return {
      ...tool,
      plainProblem: `${tool.affectedTool} me bill/report PDF banate waqt failure aaya (${code}).`,
      howToFixInCode: [
        'src/utils/pdfGenerator.ts me check karein ki Hindi/Nepali Unicode font ya logo base64 image valid aur non-corrupt hai.',
        'jsPDF / jspdf-autotable ko null/NaN numeric values na bhejein — har amount/quantity ko `Number(val || 0)` se sanitize karein.',
        'Android WebView me `androidBridge.ts` file export permission aur blob fallback verify karein.',
      ],
      riskIfUnfixed:
        'Nahi to Doodh, Byaj, ya Hamro Pasal ke customers bill/receipt PDF download aur WhatsApp share nahi kar payenge.',
      quickCheckSteps: [
        'Sample Hindi/Nepali customer name aur bill items ke saath Download PDF test karein.',
      ],
    };
  }

  // 9. Thermal Bluetooth Printer Errors
  if (tool.toolId === 'printing_bluetooth' || input.appCategory === 'bluetooth_printer_unavailable') {
    return {
      ...tool,
      plainProblem: `${tool.affectedTool} me thermal printer connect ya print karne me error aaya (${code}).`,
      howToFixInCode: [
        'android/app/src/main/AndroidManifest.xml aur Kotlin Bluetooth bridge me `BLUETOOTH_CONNECT` / `BLUETOOTH_SCAN` runtime permission check karein.',
        'src/utils/androidBridge.ts me printer bridge call se pehle paired device MAC aur socket state verify karein.',
      ],
      riskIfUnfixed:
        'Nahi to dukan/dairy par POS thermal receipt print nahi hogi.',
      quickCheckSteps: [
        'Paired thermal printer par Test Print run karein aur permission dialog flow check karein.',
      ],
    };
  }

  // 10. Local Storage / Room DB / Quota Exceeded
  if (
    tool.toolId === 'local_db' ||
    input.appCategory === 'room_storage_error' ||
    lower.includes('quotaexceeded') ||
    lower.includes('indexeddb') ||
    lower.includes('sqlite')
  ) {
    return {
      ...tool,
      plainProblem: `${tool.affectedTool} me device ke local storage / IndexedDB / Room DB write me error aaya (${code}).`,
      howToFixInCode: [
        'src/utils/offlineRoomDb.ts aur image compression (`imageOptimizer.ts`) me verify karein ki base64 photos 200KB se badi store na ho rahi hon.',
        'localStorage.setItem calls ko QuotaExceededError ke liye safe fallback + old cache cleanup ke saath handle karein.',
        'Android Room DB migration version (`GauleRoomDatabase`) schema mismatch ke liye check karein.',
      ],
      riskIfUnfixed:
        'Nahi to low-storage phones me user ke naye hisab, photos, ya notes offline save hone se ruk sakte hain!',
      quickCheckSteps: [
        'Admin -> Storage / Sync telemetry check karein aur image compression size verify karein.',
      ],
    };
  }

  // 11. Cloud Sync Engine Failure
  if (tool.toolId === 'offline_sync' || input.appCategory === 'cloud_sync_failed') {
    return {
      ...tool,
      plainProblem: `${tool.affectedTool} me offline record cloud par upload karte waqt error aaya (${code}).`,
      howToFixInCode: [
        'src/utils/firestoreSanitizer.ts me ensure karein ki Firestore write payload me `undefined` fields strip ho rahe hain.',
        'src/firebase/syncEngine.ts me batch payload size aur retry backoff queue check karein.',
        'firestore.rules me target collection ka write rule validate karein.',
      ],
      riskIfUnfixed:
        'Nahi to user ka data phone me hi "Pending" atka rahega aur naye phone par login karne par cloud restore me nahi dikhega.',
      quickCheckSteps: [
        'Online hone par Sync Now trigger karke queue pending/failed = 0 verify karein.',
      ],
    };
  }

  // 12. Google Sign-In / Auth Failure
  if (
    tool.toolId === 'auth_login' ||
    input.appCategory === 'google_login_failed' ||
    input.appCategory === 'session_expired' ||
    lower.includes('auth/')
  ) {
    return {
      ...tool,
      plainProblem: `${tool.affectedTool} me sign-in ya session token validation fail hua (${code}).`,
      howToFixInCode: [
        'Firebase Console -> Authentication -> Authorized Domains me current domain add hai ya nahi verify karein.',
        'src/utils/authManager.ts me Android native bridge (`AndroidAuth`) aur web popup/redirect fallback flow check karein.',
        'Token expire hone par silent token refresh ya user ko clean re-login prompt dein.',
      ],
      riskIfUnfixed:
        'Nahi to users Google account se login nahi kar payenge aur Admin Panel login bhi block ho sakta hai.',
      quickCheckSteps: [
        'LoginModal se Google Sign-In test karein aur browser console me `auth/*` errors check karein.',
      ],
    };
  }

  // 13. Network Offline / Fetch Failed
  if (
    input.category === 'network' ||
    input.appCategory === 'network_offline' ||
    lower.includes('failed to fetch') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound')
  ) {
    return {
      ...tool,
      plainProblem: `${tool.affectedTool} me network connection tootne ya server unreachable hone se request fail hui (${code}).`,
      howToFixInCode: [
        'API call se pehle `navigator.onLine` check karein aur offline mode me local cache / offlineRoomDb se fallback dein.',
        'src/utils/errorSystem.ts ke `withExponentialBackoff` helper se transient network calls ko retryable banayein.',
      ],
      riskIfUnfixed:
        'Nahi to gaon ya kam network wale area me users ko screen stuck ya error popup dikhega.',
      quickCheckSteps: [
        'Browser DevTools -> Offline mode on karke tool open aur save test karein.',
      ],
    };
  }

  // 14. React UI / TypeError / ReferenceError
  if (
    tool.toolId === 'react_ui' ||
    lower.includes('typeerror') ||
    lower.includes('referenceerror') ||
    lower.includes('cannot read propert') ||
    lower.includes('is not a function')
  ) {
    return {
      ...tool,
      plainProblem: `${tool.affectedTool} ke UI code me runtime JavaScript error aaya (${code}: ${message.slice(0, 120)}).`,
      howToFixInCode: [
        `File ${tool.codeLocation} me nullable object/array access par optional chaining (` + '`obj?.prop`' + `) aur safe array check (` + '`Array.isArray(x)`' + `) lagayein.`,
        'State initialize karte waqt default empty array/object rakhein taaki undefined render par crash na ho.',
        input.stackSnippet
          ? `Stack hint check karein: ${input.stackSnippet.slice(0, 140)}`
          : 'Error source component line number inspect karke null-guard add karein.',
      ],
      riskIfUnfixed:
        'Nahi to user jab yeh tool kholega ya button dabayega to screen Error Boundary crash screen par chali jayegi!',
      quickCheckSteps: [
        'Empty/new user state aur corrupt localStorage data ke saath component render test karein.',
        '`npm run lint` aur `npm run build` chalakar TypeScript safety verify karein.',
      ],
    };
  }

  // 15. Generic Clear Diagnostic Fallback
  return {
    ...tool,
    plainProblem: `${tool.affectedTool} me error record hua (${code}): ${message || 'Unexpected diagnostic event.'}`,
    howToFixInCode: [
      `Target code location (${tool.codeLocation}) kholen aur error source "${input.source || 'app'}" inspect karein.`,
      'Try/catch error handling, input validation, aur fallback state verify karein.',
      'Reproduce karke browser console / server terminal log ke saath unit test add karein.',
    ],
    riskIfUnfixed:
      `Agar isey ignore kiya gaya to ${tool.affectedTool} ka data save/load ya user flow beech me fail ho sakta hai.`,
    quickCheckSteps: [
      `${tool.affectedTool} ko open karke normal aur edge-case inputs test karein.`,
      'Fix karne ke baad Admin Panel me is error ko "Resolve" mark karein.',
    ],
  };
}
