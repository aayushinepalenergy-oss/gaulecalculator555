/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Interactive Service Connect / Disconnect & Link-Paste Modal
 * Lets Admin click any service row in System Status / Health Check / CDN / Redis
 * to inspect diagnostics, follow step-by-step setup instructions, paste a connection link,
 * verify live connectivity, or disconnect an integration cleanly.
 */

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  Eye,
  EyeOff,
  Link2,
  Plug,
  PowerOff,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  ServiceConnectionKey,
  getServiceSetupMetadata,
} from '../../utils/serviceConnectionHelpers';
import { playTapSound } from '../../utils/audio';

export interface ActiveServiceSummary {
  key: ServiceConnectionKey;
  name: string;
  status: string;
  detail?: string;
  latencyMs?: number | null;
  maskedLink?: string | null;
  customConfigured?: boolean;
}

interface ServiceConnectionModalProps {
  service: ActiveServiceSummary | null;
  onClose: () => void;
  onConnect: (key: ServiceConnectionKey, linkUrl: string) => Promise<{
    ok: boolean;
    connected?: boolean;
    status?: string;
    detail?: string;
    error?: string | null;
  }>;
  onDisconnect: (key: ServiceConnectionKey) => Promise<{
    ok: boolean;
    error?: string | null;
  }>;
}

const STATUS_PILL: Record<string, string> = {
  CONNECTED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  HEALTHY: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  WARNING: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  PENDING: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  'NOT CONNECTED': 'bg-slate-500/20 text-slate-300 border-slate-500/35',
  DISABLED: 'bg-slate-500/20 text-slate-400 border-slate-600/40',
  ERROR: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
};

export const ServiceConnectionModal: React.FC<ServiceConnectionModalProps> = ({
  service,
  onClose,
  onConnect,
  onDisconnect,
}) => {
  const [linkInput, setLinkInput] = useState('');
  const [revealSecret, setRevealSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!service) return;
    setLinkInput('');
    setRevealSecret(false);
    setFeedback(null);
  }, [service?.key]);

  useEffect(() => {
    if (!service) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [service, submitting, onClose]);

  if (!service) return null;

  const meta = getServiceSetupMetadata(service.key);
  const statusUpper = String(service.status || 'PENDING').toUpperCase();
  const isAlreadyDisconnected =
    statusUpper === 'DISABLED' || statusUpper === 'NOT CONNECTED';
  const isHealthyOrConnected =
    statusUpper === 'CONNECTED' || statusUpper === 'HEALTHY';

  const handlePasteFromClipboard = async () => {
    playTapSound();
    try {
      if (!navigator.clipboard?.readText) {
        setFeedback({
          kind: 'info',
          text: 'Clipboard button unavailable here — press Ctrl+V / long-press Paste inside the link box.',
        });
        return;
      }
      const txt = await navigator.clipboard.readText();
      if (txt && txt.trim()) {
        setLinkInput(txt.trim());
        setFeedback(null);
      } else {
        setFeedback({
          kind: 'info',
          text: 'Clipboard is empty. Copy your connection link first and paste it below.',
        });
      }
    } catch {
      setFeedback({
        kind: 'info',
        text: 'Clipboard access blocked by browser — press Ctrl+V / long-press Paste in the box.',
      });
    }
  };

  const handleConnectSubmit = async (overrideLink?: string) => {
    playTapSound();
    const effectiveLink = overrideLink !== undefined ? overrideLink : linkInput.trim();
    if (!meta.linkOptional && !effectiveLink) {
      setFeedback({
        kind: 'error',
        text: `Please paste a ${meta.title} link first (${meta.linkPlaceholder}).`,
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await onConnect(service.key, effectiveLink);
      if (!res.ok) {
        setFeedback({
          kind: 'error',
          text: res.error || 'Connection failed. Please verify the link format.',
        });
      } else if (res.connected) {
        setFeedback({
          kind: 'success',
          text: res.detail || `${meta.title} verified & connected.`,
        });
        setLinkInput('');
      } else {
        setFeedback({
          kind: res.status === 'PENDING' || res.status === 'WARNING' ? 'info' : 'error',
          text: res.error || res.detail || `Checked ${meta.title}: ${res.status || 'Not connected'}`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisconnectClick = async () => {
    playTapSound();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await onDisconnect(service.key);
      if (res.ok) {
        setFeedback({
          kind: 'info',
          text: `${meta.title} disconnected. Follow the steps below anytime to reconnect.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          text: res.error || 'Unable to disconnect service.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="service-conn-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-700/80 bg-[#0A1328] text-slate-100 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-800 bg-[#0D1936] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-500/20 border border-blue-400/30 text-sky-300 flex items-center justify-center shrink-0">
              <Plug className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="service-conn-modal-title"
                className="text-sm sm:text-base font-extrabold text-white truncate"
              >
                {meta.title}
              </h3>
              <p className="text-[11px] text-slate-400 truncate">{meta.shortDesc}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-2.5 py-0.5 rounded-lg text-[10px] font-bold border uppercase ${
                STATUS_PILL[statusUpper] || STATUS_PILL['NOT CONNECTED']
              }`}
            >
              {statusUpper}
            </span>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Close service settings"
              className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 space-y-4 overflow-y-auto text-xs">
          {/* Live Status & Masked Endpoint Box */}
          <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Live Probe Diagnostic
              </span>
              {service.latencyMs !== null && service.latencyMs !== undefined && (
                <span className="text-[11px] font-bold text-sky-300 tabular-nums">
                  {service.latencyMs} ms latency
                </span>
              )}
            </div>
            <p className="text-xs font-semibold text-slate-200 break-words">
              {service.detail || 'Click Verify & Connect to run a live check.'}
            </p>
            {service.maskedLink && (
              <div className="pt-1 flex items-center gap-1.5 text-[11px] text-sky-300 font-mono break-all">
                <Link2 className="w-3.5 h-3.5 shrink-0" />
                <span>{service.maskedLink}</span>
              </div>
            )}
          </div>

          {feedback && (
            <div
              className={`rounded-xl p-3 border text-xs font-semibold flex items-start gap-2 ${
                feedback.kind === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                  : feedback.kind === 'error'
                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-200'
                  : 'bg-sky-500/15 border-sky-500/35 text-sky-200'
              }`}
            >
              {feedback.kind === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span className="break-words">{feedback.text}</span>
            </div>
          )}

          {/* How to Connect Step-by-Step Guide */}
          <div className="rounded-xl bg-[#0D1831] border border-blue-500/25 p-3.5 space-y-2">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-sky-300">
              How to Connect ({meta.title})
            </p>
            <ol className="space-y-1.5 text-[11px] text-slate-300 list-decimal list-inside">
              {meta.steps.map((step, i) => (
                <li key={i} className="leading-relaxed">
                  {step}
                </li>
              ))}
            </ol>
          </div>

          {/* Paste Connection Link / URL Form */}
          {meta.supportsLinkPaste && (
            <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="service-link-paste-input"
                  className="text-xs font-extrabold text-white"
                >
                  {meta.linkLabel}
                </label>
                <button
                  type="button"
                  onClick={handlePasteFromClipboard}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-sky-300 flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <ClipboardPaste className="w-3 h-3" />
                  <span>Paste Link</span>
                </button>
              </div>

              <div className="relative flex items-center">
                <input
                  id="service-link-paste-input"
                  type={meta.sensitiveInput && !revealSecret ? 'password' : 'text'}
                  value={linkInput}
                  onChange={(e) => setLinkInput(e.target.value)}
                  placeholder={meta.linkPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full bg-[#0B1426] border border-slate-700 focus:border-blue-500 rounded-xl px-3 py-2.5 text-xs font-mono text-white placeholder:text-slate-500 outline-none pr-10"
                />
                {meta.sensitiveInput && (
                  <button
                    type="button"
                    onClick={() => setRevealSecret((v) => !v)}
                    aria-label={revealSecret ? 'Hide secret link' : 'Show secret link'}
                    className="absolute right-2.5 p-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    {revealSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                )}
              </div>

              <p className="text-[10px] text-slate-400">{meta.linkFormatHint}</p>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting || (!meta.linkOptional && !linkInput.trim())}
                  onClick={() => void handleConnectSubmit()}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
                  <span>
                    {submitting
                      ? 'Testing Connection...'
                      : linkInput.trim()
                      ? 'Verify & Connect Link'
                      : isHealthyOrConnected
                      ? 'Re-Test Connection'
                      : 'Connect / Verify'}
                  </span>
                </button>

                {meta.linkOptional && isAlreadyDisconnected && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleConnectSubmit('')}
                    className="px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/35 text-emerald-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    Reconnect Default
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Disconnect Control */}
          <div className="rounded-xl bg-[#070E1D] border border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-200">Disconnect Integration</p>
              <p className="text-[10px] text-slate-400 mt-0.5">{meta.disconnectNote}</p>
            </div>
            <button
              type="button"
              disabled={submitting || isAlreadyDisconnected}
              onClick={handleDisconnectClick}
              className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
            >
              <PowerOff className="w-3.5 h-3.5" />
              <span>{isAlreadyDisconnected ? 'Disconnected' : 'Disconnect'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
