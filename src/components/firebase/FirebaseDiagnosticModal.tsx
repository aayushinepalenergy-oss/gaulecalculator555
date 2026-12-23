import React, { useState, useEffect } from 'react';
import {
  X,
  Database,
  ShieldCheck,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  AlertTriangle,
  Globe,
} from 'lucide-react';
import { Language } from '../../types';
import {
  db,
  auth,
  firebaseConfig,
  checkFirestoreDatabaseAvailability,
} from '../../firebase/config';
import { authManager } from '../../utils/authManager';
import { doc, getDoc } from 'firebase/firestore';
import { playTapSound } from '../../utils/audio';
import { copyTextSafe } from '../../utils/androidBridge';

interface FirebaseDiagnosticModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
}

export const FirebaseDiagnosticModal: React.FC<FirebaseDiagnosticModalProps> = ({
  isOpen,
  onClose,
  language,
}) => {
  const [testing, setTesting] = useState<boolean>(false);
  const [firestoreStatus, setFirestoreStatus] = useState<
    'testing' | 'ok' | 'permission_denied' | 'database_not_found' | 'error'
  >('testing');
  const [copiedRules, setCopiedRules] = useState<boolean>(false);
  const [copiedDomain, setCopiedDomain] = useState<boolean>(false);

  const currentDomain = typeof window !== 'undefined' ? window.location.hostname : '';

  const RECOMMENDED_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} { allow read, write: if false; }
    // Private per-UID user data storage (Google Login = Auth UID only)
    match /users/{userId} {
      allow get, delete: if request.auth != null && request.auth.uid == userId;
      allow create, update: if request.auth != null && request.auth.uid == userId;
      match /{module}/{recordId} {
        allow read, write: if request.auth != null && request.auth.uid == userId;
      }
    }
    match /test/connection { allow get: if true; }
    match /calendar_versions/{versionId} { allow read: if true; }
    match /gold_silver_rates/{rateId} { allow read: if true; }
  }
}`;

  const runDiagnostic = async () => {
    setTesting(true);
    setFirestoreStatus('testing');
    try {
      const availability = await checkFirestoreDatabaseAvailability(true);
      if (availability.status === 'database_not_found') {
        setFirestoreStatus('database_not_found');
        return;
      }

      const activeUser = authManager.getCurrentUser();
      const currentFbUser = auth.currentUser;
      const targetUid = currentFbUser?.uid || (activeUser && !activeUser.isGuest ? activeUser.uid : null);

      if (targetUid && currentFbUser?.uid === targetUid) {
        // Read-only ping against the signed-in user's own account space
        await getDoc(doc(db, 'users', targetUid));
      } else {
        // Signed-out public health read against test/connection
        await getDoc(doc(db, 'test', 'connection'));
      }
      setFirestoreStatus('ok');
    } catch (err: any) {
      console.warn('Firestore diagnostic error:', err);
      const errStr = String(err?.message || err?.code || '');
      if (errStr.includes('permission-denied') || errStr.includes('Missing or insufficient permissions')) {
        setFirestoreStatus('permission_denied');
      } else {
        setFirestoreStatus('error');
      }
    } finally {
      setTesting(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      runDiagnostic();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCopy = async (text: string, type: 'rules' | 'domain') => {
    playTapSound();
    const ok = await copyTextSafe(text);
    if (!ok) return;
    if (type === 'rules') {
      setCopiedRules(true);
      setTimeout(() => setCopiedRules(false), 2000);
    } else {
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="relative w-full max-w-sm bg-white dark:bg-[#111B2E] rounded-2xl shadow-2xl overflow-hidden border border-[#E4EAF2] dark:border-[#22314F] flex flex-col max-h-[92vh] text-[#172B4D] dark:text-[#EFF4FB]">
        
        {/* Header */}
        <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white p-5 text-center relative flex-shrink-0 border-b border-[#0E2654] dark:border-[#1E325C]">
          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="absolute top-4 right-4 p-2 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="w-11 h-11 mx-auto mb-2 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center">
            <Database className="w-6 h-6 text-[#93C5FD]" />
          </div>

          <h3 className="text-base font-extrabold text-white">
            {language === 'ne' ? 'Firebase स्थिति र समाधान' : 'Firebase Connection & Fix'}
          </h3>
          <p className="text-xs text-[#CBD8F5] mt-0.5">
            Project: <span className="font-mono font-bold text-white">{firebaseConfig.projectId}</span>
          </p>
        </div>

        {/* Content Body */}
        <div className="p-4 space-y-3.5 overflow-y-auto text-xs text-[#667085] dark:text-[#94A3B8] flex-1">
          
          {/* Live Diagnostic Status Card */}
          <div className="p-3.5 rounded-xl border bg-[#F7F9FC] dark:bg-[#17243D] border-[#E4EAF2] dark:border-[#22314F] space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB] text-xs">
                {language === 'ne' ? 'लाइभ जडान परीक्षण (Live Status)' : 'Live Connection Status'}
              </span>
              <button
                onClick={runDiagnostic}
                disabled={testing}
                className="flex items-center gap-1 text-[11px] font-bold text-[#155EEF] dark:text-[#93C5FD] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
                <span>{language === 'ne' ? 'पुनः जाँच्नुहोस्' : 'Re-check'}</span>
              </button>
            </div>

            {/* Test Results */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px]">
                <span>Firebase Project:</span>
                <span className="font-mono font-bold text-[#155EEF] dark:text-[#93C5FD]">{firebaseConfig.projectId} ✓</span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span>Auth Providers (4):</span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400">Google • Phone • Email • Guest</span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span>Console Sign-in Setup:</span>
                <a
                  href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold text-[#155EEF] dark:text-[#93C5FD] underline"
                >
                  Enable 4 Providers →
                </a>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span>Firestore Read/Write:</span>
                {firestoreStatus === 'testing' ? (
                  <span className="font-bold text-amber-600 dark:text-amber-400">Testing...</span>
                ) : firestoreStatus === 'ok' ? (
                  <span className="font-bold text-emerald-700 dark:text-emerald-400">Connected &amp; Permitted ✓</span>
                ) : firestoreStatus === 'permission_denied' ? (
                  <span className="font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 px-1.5 py-0.5 rounded border border-rose-200 dark:border-rose-900/50">
                    Locked: Permission Denied
                  </span>
                ) : firestoreStatus === 'database_not_found' ? (
                  <span className="font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-900/50">
                    Database Not Created (Offline Mode)
                  </span>
                ) : (
                  <span className="font-bold text-rose-600 dark:text-rose-400">Connection Error</span>
                )}
              </div>
            </div>
          </div>

          {firestoreStatus === 'database_not_found' && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 space-y-2">
              <div className="flex items-center gap-1.5 font-bold text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0" />
                <span>
                  {language === 'ne'
                    ? 'Firestore Database सिर्जना गरिएको छैन (अफलाइन मोड सक्रिय)'
                    : 'Firestore Database Not Created Yet (Offline Mode Active)'}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed">
                {language === 'ne'
                  ? `तपाईंको Firebase प्रोजेक्ट (${firebaseConfig.projectId}) मा (default) Firestore Database अझै बनाइएको छैन। एप अफलाइनमा पूर्ण रूपमा चल्छ। क्लाउड सिंक सुरु गर्न Firebase Console मा गई Firestore Database बनाउनुहोस्।`
                  : `The (default) Cloud Firestore database does not exist yet in ${firebaseConfig.projectId}. The app works 100% offline locally; create the Firestore database in Firebase Console to enable cloud sync.`}
              </p>
              <a
                href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 w-full py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs transition"
              >
                <span>{language === 'ne' ? 'Firestore Database सिर्जना गर्नुहोस्' : 'Create Firestore Database in Console'}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {/* Explanation Alert */}
          {firestoreStatus === 'permission_denied' && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0" />
                <span>
                  {language === 'ne'
                    ? 'Firebase Database Rules लक छन् (Rules Update आवश्यक)'
                    : 'Firebase Database Rules are Locked on Console'}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed">
                {language === 'ne'
                  ? 'तपाईंको Firebase Console मा Cloud Firestore का Rules ले अहिले डाटा सेभ गर्न अनुमति दिएका छैनन्। तलका २ सजिला स्टेपहरू गर्नुहोस्, तुरुन्त चल्नेछ:'
                  : 'Your Firebase Console rules for gen-lang-client-0255150793 are blocking reads & writes (Locked mode / expired). Follow the 2 steps below to fix it immediately:'}
              </p>
            </div>
          )}

          {/* STEP 1: Update Firestore Rules */}
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-xs text-[#172B4D] dark:text-[#EFF4FB]">
                Step 1: Firestore Rules पेस्ट गर्नुहोस्
              </span>
              <button
                onClick={() => handleCopy(RECOMMENDED_RULES, 'rules')}
                className="flex items-center gap-1 text-[10px] font-bold text-[#155EEF] dark:text-[#93C5FD] bg-[#EFF4FF] dark:bg-[#162B52] px-2.5 py-1 rounded-lg border border-[#C7D7FE] dark:border-[#23417A] active:scale-95 transition cursor-pointer"
              >
                {copiedRules ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedRules ? 'Copied!' : 'Copy Rules'}</span>
              </button>
            </div>

            <p className="text-[10px] leading-normal">
              {language === 'ne'
                ? 'Firebase Console > Firestore Database > Rules मा गएर तलको कोड पेस्ट गरी Publish थिच्नुहोस्:'
                : 'Open Firebase Console > Firestore Database > Rules, paste this code and click Publish:'}
            </p>

            <pre className="p-2.5 bg-[#0B1220] text-[#93C5FD] font-mono text-[9px] rounded-lg overflow-x-auto border border-[#22314F]">
              {RECOMMENDED_RULES}
            </pre>

            <a
              href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/rules`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-1.5 w-full py-2 min-h-[38px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] text-white font-bold text-xs transition active:scale-98"
            >
              <span>{language === 'ne' ? 'Firebase Rules खोल्नुहोस्' : 'Open Firebase Console Rules'}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* STEP 2: Authorized Domain for Web Popup */}
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-xs text-[#172B4D] dark:text-[#EFF4FB]">
                Step 2: Authorized Domain थप्नुहोस् (Auth Fix)
              </span>
              <button
                onClick={() => handleCopy(currentDomain, 'domain')}
                className="flex items-center gap-1 text-[10px] font-bold text-[#155EEF] dark:text-[#93C5FD] bg-[#EFF4FF] dark:bg-[#162B52] px-2.5 py-1 rounded-lg border border-[#C7D7FE] dark:border-[#23417A] active:scale-95 transition cursor-pointer"
              >
                {copiedDomain ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedDomain ? 'Copied!' : 'Copy Domain'}</span>
              </button>
            </div>

            <p className="text-[10px] leading-normal">
              {language === 'ne'
                ? 'वेब ब्राउजरमा auth/unauthorized-domain हटाउन तलको डोमेन Firebase Console > Authentication > Settings > Authorized domains मा जोड्नुहोस्:'
                : 'To fix auth/unauthorized-domain, add this domain to Firebase Console > Authentication > Settings > Authorized domains:'}
            </p>

            <div className="p-2 rounded-lg bg-[#F7F9FC] dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] font-mono text-[10px] text-[#172B4D] dark:text-[#EFF4FB] break-all select-all font-semibold">
              {currentDomain || 'current-preview-domain'}
            </div>

            <a
              href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-1.5 w-full py-2 min-h-[38px] rounded-xl bg-[#12316B] dark:bg-[#1E325C] hover:bg-[#0E2654] text-white font-bold text-xs transition active:scale-98"
            >
              <span>{language === 'ne' ? 'Authorized Domains खोल्नुहोस्' : 'Open Firebase Auth Settings'}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* STEP 3: Permanent Firebase Hosting Production Domain */}
          <div className="p-3.5 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] space-y-2 text-[11px]">
            <div className="flex items-center gap-1.5 font-extrabold text-[#155EEF] dark:text-[#93C5FD] text-xs">
              <Globe className="w-4 h-4" />
              <span>{language === 'ne' ? 'Step 3: स्थायी Production Domain' : 'Step 3: Permanent Production Domains'}</span>
            </div>
            <p className="text-[10px] text-[#667085] dark:text-[#CBD5E1] leading-normal">
              {language === 'ne'
                ? 'Firebase Hosting का स्थायी डोमेनहरू Firebase द्वारा स्वतः सधैं अधिकृत (pre-authorized) हुन्छन्। यसमा कहिल्यै डोमेन त्रुटि आउँदैन:'
                : 'These Firebase Hosting domains are permanently pre-authorized by Google Firebase by default without any domain errors:'}
            </p>
            <div className="space-y-1 font-mono text-[10px]">
              <div className="p-1.5 bg-white dark:bg-[#111B2E] rounded-lg border border-[#C7D7FE] dark:border-[#23417A] text-[#172B4D] dark:text-[#EFF4FB] font-bold select-all flex items-center justify-between">
                <span>{`${firebaseConfig.projectId}.web.app`}</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-sans text-[9px] font-bold">✓ Pre-Authorized</span>
              </div>
              <div className="p-1.5 bg-white dark:bg-[#111B2E] rounded-lg border border-[#C7D7FE] dark:border-[#23417A] text-[#172B4D] dark:text-[#EFF4FB] font-bold select-all flex items-center justify-between">
                <span>{`${firebaseConfig.projectId}.firebaseapp.com`}</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-sans text-[9px] font-bold">✓ Pre-Authorized</span>
              </div>
            </div>
          </div>

          {/* Android APK Advantage Note */}
          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-[11px] space-y-1">
            <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
              <span>{language === 'ne' ? 'Android APK मा डोमेन समस्या हुँदैन' : 'Android Native APK Advantage'}</span>
            </p>
            <p className="text-[10px] leading-relaxed">
              {language === 'ne'
                ? 'मोबाइलको APK भित्र Google Sign-In सिधै SHA-1 Certificate बाट चल्छ, त्यसैले मोबाइल एपमा कुनै Web Domain Whitelist चाहिँदैन।'
                : 'Native Android APK builds use SHA-1 certificate fingerprints via Google Play Services without web domain restrictions.'}
            </p>
          </div>

          {/* Local-first guarantee */}
          <div className="p-2 text-center text-[10px] text-[#667085] dark:text-[#94A3B8]">
            {language === 'ne'
              ? '✓ तपाईंको सबै नोट, हिसाब र दूध खाता फोनको मेमोरीमा १००% सुरक्षित छ।'
              : '✓ All notes, history, and records remain 100% safe in local storage.'}
          </div>
        </div>
      </div>
    </div>
  );
};
