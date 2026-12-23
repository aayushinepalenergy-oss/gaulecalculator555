/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE QR GENERATOR — 100% LOCAL ONLINE + OFFLINE QR CODE CREATOR
 *
 * Supports: Text, Website URL, Wi-Fi, Phone Number, Email, Contact/vCard, SMS.
 * Local generation via `qrcode` (zero network/API calls) + PNG/JPG export, Share, & History.
 */

import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  BookmarkCheck,
  Contact,
  Download,
  Edit3,
  Globe,
  History,
  Mail,
  MessageSquare,
  Phone,
  QrCode,
  Search,
  Share2,
  Trash2,
  Type,
  Wifi,
  X,
} from 'lucide-react';
import { Language } from '../../types';
import { pick5 } from '../../utils/i18nHelper';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import {
  downloadBlobFile,
  downloadDataUrlFile,
  shareBlobNative,
} from '../../utils/androidBridge';
import {
  QrContentType,
  QrGeneratorDraft,
  buildQrPayloadFromDraft,
  createEmptyQrDraft,
  getHexContrastRatio,
  parseScannedQrPayload,
} from '../../utils/qrPayloadParser';
import {
  SavedGeneratedQrItem,
  deleteGeneratedQrItem,
  getGeneratedQrHistory,
  renameGeneratedQrItem,
  saveGeneratedQrItem,
} from '../../utils/qrToolsStorage';

interface QrGeneratorToolProps {
  language: Language;
  showToast?: (msg: string) => void;
}

const QR_TYPES: Array<{
  id: QrContentType;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'text', label: 'Text', Icon: Type },
  { id: 'url', label: 'Website URL', Icon: Globe },
  { id: 'wifi', label: 'Wi-Fi', Icon: Wifi },
  { id: 'phone', label: 'Phone', Icon: Phone },
  { id: 'email', label: 'Email', Icon: Mail },
  { id: 'vcard', label: 'Contact', Icon: Contact },
  { id: 'sms', label: 'SMS', Icon: MessageSquare },
];

const FG_PRESETS = ['#18243A', '#000000', '#2455C5', '#0F766E', '#991B1B', '#6D28D9'];
const BG_PRESETS = ['#FFFFFF', '#F8FAFC', '#FEF3C7', '#EFF6FF', '#ECFDF5'];

export const QrGeneratorTool: React.FC<QrGeneratorToolProps> = ({ language, showToast }) => {
  const [activeTab, setActiveTab] = useState<'create' | 'history'>('create');
  const [draft, setDraft] = useState<QrGeneratorDraft>(() => createEmptyQrDraft());
  const [qrName, setQrName] = useState('');
  const [fgColor, setFgColor] = useState('#18243A');
  const [bgColor, setBgColor] = useState('#FFFFFF');
  const [sizePx, setSizePx] = useState<256 | 512 | 1024 | 2048>(512);
  const [errorCorrectionLevel, setErrorCorrectionLevel] = useState<'L' | 'M' | 'Q' | 'H'>('M');
  const [previewDataUrl, setPreviewDataUrl] = useState<string>('');

  const [history, setHistory] = useState<SavedGeneratedQrItem[]>(() => getGeneratedQrHistory());
  const [historySearch, setHistorySearch] = useState('');
  const [renameTarget, setRenameTarget] = useState<{ id: string; value: string } | null>(null);

  const payload = useMemo(() => buildQrPayloadFromDraft(draft), [draft]);
  const contrastRatio = useMemo(() => getHexContrastRatio(fgColor, bgColor), [fgColor, bgColor]);

  // Generate instant QR locally whenever inputs or style change
  useEffect(() => {
    let cancelled = false;
    if (!payload) {
      setPreviewDataUrl('');
      return;
    }

    QRCode.toDataURL(payload, {
      width: Math.min(sizePx, 640),
      margin: 2,
      errorCorrectionLevel,
      color: {
        dark: fgColor,
        light: bgColor,
      },
    })
      .then((url) => {
        if (!cancelled) setPreviewDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPreviewDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [payload, fgColor, bgColor, sizePx, errorCorrectionLevel]);

  const buildHighResCanvas = async (
    targetPayload = payload,
    fg = fgColor,
    bg = bgColor,
    sz: number = sizePx,
    ecl: 'L' | 'M' | 'Q' | 'H' = errorCorrectionLevel
  ): Promise<HTMLCanvasElement> => {
    const canvas = document.createElement('canvas');
    await QRCode.toCanvas(canvas, targetPayload, {
      width: sz,
      margin: 2,
      errorCorrectionLevel: ecl,
      color: { dark: fg, light: bg },
    });
    return canvas;
  };

  const handleDownloadFormat = async (format: 'png' | 'jpg') => {
    if (!payload) return;
    playTapSound();
    const baseName = (qrName.trim() || `GAULE_QR_${draft.type}`).replace(/[\\/:*?"<>|\s]+/g, '_');
    const canvas = await buildHighResCanvas();
    if (format === 'png') {
      const url = canvas.toDataURL('image/png');
      downloadDataUrlFile(url, `${baseName}.png`);
    } else {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.96)
      );
      if (blob) {
        await downloadBlobFile(blob, `${baseName}.jpg`, 'image/jpeg');
      }
    }
    playSuccessSound();
    showToast?.(
      pick5(language, {
        en: `QR saved as ${format.toUpperCase()} (${sizePx}px).`,
        ne: `QR ${format.toUpperCase()} (${sizePx}px) सेभ भयो।`,
        hi: `QR ${format.toUpperCase()} (${sizePx}px) सेव हो गया।`,
        bho: `QR ${format.toUpperCase()} (${sizePx}px) सेव हो गइल।`,
        mai: `QR ${format.toUpperCase()} (${sizePx}px) सेव भेल।`,
      })
    );
  };

  const handleShareQr = async (
    customPayload = payload,
    customName = qrName,
    fg = fgColor,
    bg = bgColor,
    sz: number = sizePx,
    ecl: 'L' | 'M' | 'Q' | 'H' = errorCorrectionLevel
  ) => {
    if (!customPayload) return;
    playTapSound();
    const baseName = (customName.trim() || 'GAULE_QR').replace(/[\\/:*?"<>|\s]+/g, '_');
    const canvas = await buildHighResCanvas(customPayload, fg, bg, sz, ecl);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (blob) {
      await shareBlobNative(blob, `${baseName}.png`, customName || 'GAULE QR Code', 'image/png');
    }
  };

  const handleSaveToHistory = () => {
    if (!payload) return;
    playSuccessSound();
    const defaultLabel =
      qrName.trim() ||
      (draft.type === 'wifi'
        ? draft.wifiSsid.trim() || 'Wi-Fi QR'
        : draft.type === 'vcard'
        ? draft.contactName.trim() || 'Contact QR'
        : `${draft.type.toUpperCase()} QR`);

    saveGeneratedQrItem({
      name: defaultLabel,
      type: draft.type,
      payload,
      fgColor,
      bgColor,
      sizePx,
      errorCorrectionLevel,
      previewDataUrl,
    });
    setHistory(getGeneratedQrHistory());
    showToast?.(
      pick5(language, {
        en: 'QR saved to local history!',
        ne: 'QR लोकल इतिहासमा सेभ भयो!',
        hi: 'QR लोकल हिस्ट्री में सेव हो गया!',
        bho: 'QR लोकल हिस्ट्री में सेव हो गइल!',
        mai: 'QR लोकल हिस्ट्री मे सेव भेल!',
      })
    );
  };

  const handleLoadHistoryItem = (item: SavedGeneratedQrItem) => {
    playTapSound();
    const parsed = parseScannedQrPayload(item.payload);
    const nextDraft = createEmptyQrDraft();
    nextDraft.type = item.type;
    if (item.type === 'wifi' && parsed.wifi) {
      nextDraft.wifiSsid = parsed.wifi.ssid;
      nextDraft.wifiPassword = parsed.wifi.password;
      nextDraft.wifiEncryption =
        parsed.wifi.encryption === 'WEP'
          ? 'WEP'
          : parsed.wifi.encryption === 'NOPASS'
          ? 'nopass'
          : 'WPA';
      nextDraft.wifiHidden = parsed.wifi.hidden;
    } else if (item.type === 'url') {
      nextDraft.url = parsed.url || item.payload;
    } else if (item.type === 'phone') {
      nextDraft.phone = parsed.phone || item.payload.replace(/^tel:/i, '');
    } else if (item.type === 'email' && parsed.email) {
      nextDraft.emailTo = parsed.email.to;
      nextDraft.emailSubject = parsed.email.subject;
      nextDraft.emailBody = parsed.email.body;
    } else if (item.type === 'vcard' && parsed.contact) {
      nextDraft.contactName = parsed.contact.name;
      nextDraft.contactPhone = parsed.contact.phone;
      nextDraft.contactEmail = parsed.contact.email;
      nextDraft.contactOrg = parsed.contact.org;
      nextDraft.contactAddress = parsed.contact.address;
    } else if (item.type === 'sms' && parsed.sms) {
      nextDraft.smsPhone = parsed.sms.phone;
      nextDraft.smsMessage = parsed.sms.message;
    } else {
      nextDraft.text = item.payload;
    }

    setDraft(nextDraft);
    setQrName(item.name);
    setFgColor(item.fgColor);
    setBgColor(item.bgColor);
    setSizePx((item.sizePx as 256 | 512 | 1024 | 2048) || 512);
    setErrorCorrectionLevel(item.errorCorrectionLevel || 'M');
    setActiveTab('create');
  };

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        h.type.toLowerCase().includes(q) ||
        h.payload.toLowerCase().includes(q)
    );
  }, [history, historySearch]);

  return (
    <div className="space-y-4 pb-4 select-none">
      {/* Tabs: Create QR vs History */}
      <div className="neu-inset rounded-2xl p-1.5 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => {
            playTapSound();
            setActiveTab('create');
          }}
          className={`min-h-[42px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'create'
              ? 'neu-btn-blue text-white'
              : 'text-[#68758A] dark:text-[#94A3B8]'
          }`}
        >
          <QrCode className="w-4 h-4" />
          <span>
            {pick5(language, {
              en: 'Create QR',
              ne: 'QR बनाउनुहोस्',
              hi: 'QR बनाएं',
              bho: 'QR बनाईं',
              mai: 'QR बनाउ',
            })}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            playTapSound();
            setHistory(getGeneratedQrHistory());
            setActiveTab('history');
          }}
          className={`min-h-[42px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'history'
              ? 'neu-btn-blue text-white'
              : 'text-[#68758A] dark:text-[#94A3B8]'
          }`}
        >
          <History className="w-4 h-4" />
          <span>
            {pick5(language, {
              en: `History (${history.length})`,
              ne: `इतिहास (${history.length})`,
              hi: `इतिहास (${history.length})`,
              bho: `इतिहास (${history.length})`,
              mai: `इतिहास (${history.length})`,
            })}
          </span>
        </button>
      </div>

      {activeTab === 'create' && (
        <div className="space-y-4">
          {/* QR Type Selector (7 Types) */}
          <div className="flex items-center gap-2 overflow-x-auto py-1 scrollbar-none">
            {QR_TYPES.map(({ id, label, Icon }) => {
              const selected = draft.type === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setDraft((d) => ({ ...d, type: id }));
                  }}
                  className={`min-h-[38px] px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    selected
                      ? 'neu-btn-blue text-white'
                      : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Form Inputs for Active QR Type */}
          <div className="neu-card rounded-3xl p-4 space-y-3">
            {draft.type === 'text' && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                  Text Content
                </label>
                <textarea
                  rows={3}
                  value={draft.text}
                  onChange={(e) => setDraft({ ...draft, text: e.target.value })}
                  placeholder="Enter any text, note, or message..."
                  className="w-full neu-inset rounded-2xl p-3 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                />
              </div>
            )}

            {draft.type === 'url' && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                  Website URL
                </label>
                <input
                  type="url"
                  value={draft.url}
                  onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                  placeholder="https://example.com"
                  className="w-full min-h-[44px] neu-inset rounded-2xl px-3.5 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none"
                />
              </div>
            )}

            {draft.type === 'wifi' && (
              <div className="space-y-2.5">
                <div>
                  <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                    Wi-Fi Name (SSID)
                  </label>
                  <input
                    type="text"
                    value={draft.wifiSsid}
                    onChange={(e) => setDraft({ ...draft, wifiSsid: e.target.value })}
                    placeholder="MyHomeWiFi"
                    className="mt-1 w-full min-h-[42px] neu-inset rounded-2xl px-3.5 text-xs font-bold outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                      Security
                    </label>
                    <select
                      value={draft.wifiEncryption}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          wifiEncryption: e.target.value as 'WPA' | 'WEP' | 'nopass',
                        })
                      }
                      className="mt-1 w-full min-h-[42px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
                    >
                      <option value="WPA">WPA / WPA2</option>
                      <option value="WEP">WEP</option>
                      <option value="nopass">No Password</option>
                    </select>
                  </div>
                  {draft.wifiEncryption !== 'nopass' && (
                    <div>
                      <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                        Password
                      </label>
                      <input
                        type="text"
                        value={draft.wifiPassword}
                        onChange={(e) => setDraft({ ...draft, wifiPassword: e.target.value })}
                        placeholder="Wi-Fi Password"
                        className="mt-1 w-full min-h-[42px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
                      />
                    </div>
                  )}
                </div>
                <label className="flex items-center gap-2 text-xs font-bold text-[#68758A] dark:text-[#94A3B8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.wifiHidden}
                    onChange={(e) => setDraft({ ...draft, wifiHidden: e.target.checked })}
                  />
                  <span>Hidden Wi-Fi Network</span>
                </label>
              </div>
            )}

            {draft.type === 'phone' && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                  Phone Number
                </label>
                <input
                  type="tel"
                  value={draft.phone}
                  onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                  placeholder="+977 98..."
                  className="w-full min-h-[44px] neu-inset rounded-2xl px-3.5 text-xs font-bold outline-none"
                />
              </div>
            )}

            {draft.type === 'email' && (
              <div className="space-y-2.5">
                <input
                  type="email"
                  value={draft.emailTo}
                  onChange={(e) => setDraft({ ...draft, emailTo: e.target.value })}
                  placeholder="Recipient email (name@example.com)"
                  className="w-full min-h-[42px] neu-inset rounded-2xl px-3.5 text-xs font-bold outline-none"
                />
                <input
                  type="text"
                  value={draft.emailSubject}
                  onChange={(e) => setDraft({ ...draft, emailSubject: e.target.value })}
                  placeholder="Subject (optional)"
                  className="w-full min-h-[42px] neu-inset rounded-2xl px-3.5 text-xs font-bold outline-none"
                />
                <textarea
                  rows={2}
                  value={draft.emailBody}
                  onChange={(e) => setDraft({ ...draft, emailBody: e.target.value })}
                  placeholder="Email message (optional)"
                  className="w-full neu-inset rounded-2xl p-3 text-xs font-semibold outline-none"
                />
              </div>
            )}

            {draft.type === 'vcard' && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={draft.contactName}
                    onChange={(e) => setDraft({ ...draft, contactName: e.target.value })}
                    placeholder="Full Name"
                    className="w-full min-h-[40px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
                  />
                  <input
                    type="tel"
                    value={draft.contactPhone}
                    onChange={(e) => setDraft({ ...draft, contactPhone: e.target.value })}
                    placeholder="Phone"
                    className="w-full min-h-[40px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="email"
                    value={draft.contactEmail}
                    onChange={(e) => setDraft({ ...draft, contactEmail: e.target.value })}
                    placeholder="Email"
                    className="w-full min-h-[40px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
                  />
                  <input
                    type="text"
                    value={draft.contactOrg}
                    onChange={(e) => setDraft({ ...draft, contactOrg: e.target.value })}
                    placeholder="Shop / Organization"
                    className="w-full min-h-[40px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
                  />
                </div>
                <input
                  type="text"
                  value={draft.contactAddress}
                  onChange={(e) => setDraft({ ...draft, contactAddress: e.target.value })}
                  placeholder="Address"
                  className="w-full min-h-[40px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
                />
              </div>
            )}

            {draft.type === 'sms' && (
              <div className="space-y-2">
                <input
                  type="tel"
                  value={draft.smsPhone}
                  onChange={(e) => setDraft({ ...draft, smsPhone: e.target.value })}
                  placeholder="Phone Number (+977...)"
                  className="w-full min-h-[42px] neu-inset rounded-2xl px-3.5 text-xs font-bold outline-none"
                />
                <textarea
                  rows={2}
                  value={draft.smsMessage}
                  onChange={(e) => setDraft({ ...draft, smsMessage: e.target.value })}
                  placeholder="SMS Message..."
                  className="w-full neu-inset rounded-2xl p-3 text-xs font-semibold outline-none"
                />
              </div>
            )}
          </div>

          {/* Style, Color, Size & Error Correction Options */}
          <div className="neu-card rounded-3xl p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              {/* Foreground Color */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                  QR Color
                </label>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <input
                    type="color"
                    value={fgColor}
                    onChange={(e) => setFgColor(e.target.value)}
                    aria-label="QR Foreground Color"
                    className="w-8 h-8 rounded-lg border-0 cursor-pointer bg-transparent"
                  />
                  {FG_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setFgColor(c)}
                      style={{ backgroundColor: c }}
                      className={`w-5 h-5 rounded-full border ${
                        fgColor.toLowerCase() === c.toLowerCase()
                          ? 'ring-2 ring-[#2455C5] ring-offset-1'
                          : 'border-slate-300'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Background Color */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                  Background Color
                </label>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <input
                    type="color"
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                    aria-label="QR Background Color"
                    className="w-8 h-8 rounded-lg border-0 cursor-pointer bg-transparent"
                  />
                  {BG_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setBgColor(c)}
                      style={{ backgroundColor: c }}
                      className={`w-5 h-5 rounded-full border ${
                        bgColor.toLowerCase() === c.toLowerCase()
                          ? 'ring-2 ring-[#2455C5] ring-offset-1'
                          : 'border-slate-300'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            {contrastRatio < 2.5 && (
              <div className="rounded-2xl p-2.5 bg-amber-500/15 border border-amber-500/30 flex items-center gap-2 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Low color contrast ({contrastRatio.toFixed(1)}:1). Choose a darker QR or lighter background for reliable scanning.
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                  Export Size
                </label>
                <select
                  value={sizePx}
                  onChange={(e) => setSizePx(Number(e.target.value) as 256 | 512 | 1024 | 2048)}
                  className="mt-1 w-full min-h-[40px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
                >
                  <option value={256}>256 × 256 px</option>
                  <option value={512}>512 × 512 px</option>
                  <option value={1024}>1024 × 1024 px (HD)</option>
                  <option value={2048}>2048 × 2048 px (Ultra HD)</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
                  Error Correction
                </label>
                <select
                  value={errorCorrectionLevel}
                  onChange={(e) =>
                    setErrorCorrectionLevel(e.target.value as 'L' | 'M' | 'Q' | 'H')
                  }
                  className="mt-1 w-full min-h-[40px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
                >
                  <option value="L">L (7% recovery)</option>
                  <option value="M">M (15% balanced)</option>
                  <option value="Q">Q (25% high)</option>
                  <option value="H">H (30% max)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Live QR Preview + Save / Download / Share */}
          <div className="neu-card rounded-3xl p-4 space-y-3.5 text-center">
            {previewDataUrl ? (
              <div className="space-y-3">
                <div className="inline-block p-3 rounded-2xl neu-inset">
                  <img
                    src={previewDataUrl}
                    alt="Generated QR Preview"
                    className="w-52 h-52 object-contain rounded-xl mx-auto"
                  />
                </div>

                {/* QR Name & Save to History */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={qrName}
                    onChange={(e) => setQrName(e.target.value)}
                    placeholder="QR Name (e.g. Shop Wi-Fi)"
                    className="flex-1 min-h-[42px] neu-inset rounded-2xl px-3.5 text-xs font-bold outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveToHistory}
                    className="neu-btn-blue px-4 min-h-[42px] rounded-2xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <BookmarkCheck className="w-4 h-4" />
                    <span>Save</span>
                  </button>
                </div>

                {/* Export PNG / JPG / Share */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDownloadFormat('png')}
                    className="neu-btn py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#2455C5]" />
                    <span>PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadFormat('jpg')}
                    className="neu-btn py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-600" />
                    <span>JPG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareQr()}
                    className="neu-btn py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5 text-amber-600" />
                    <span>Share</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-8 space-y-2 text-[#68758A] dark:text-[#94A3B8]">
                <QrCode className="w-10 h-10 mx-auto opacity-45" />
                <p className="text-xs font-bold">
                  {pick5(language, {
                    en: 'Enter details above to generate your offline QR code instantly.',
                    ne: 'तुरुन्त अफलाइन QR कोड बनाउन माथि विवरण भर्नुहोस्।',
                    hi: 'तुरंत ऑफ़लाइन QR कोड बनाने के लिए ऊपर विवरण भरें।',
                    bho: 'तुरंत ऑफ़लाइन QR कोड बनावे खातिर ऊपर जानकारी भरीं।',
                    mai: 'तुरंत ऑफ़लाइन QR कोड बनेबाक लेल ऊपर विवरण भरू।',
                  })}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SAVED QR HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#68758A] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search saved QR codes..."
              className="w-full min-h-[42px] neu-inset rounded-2xl pl-10 pr-8 text-xs font-semibold outline-none"
            />
            {historySearch && (
              <button
                type="button"
                onClick={() => setHistorySearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#68758A]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {filteredHistory.length === 0 ? (
            <div className="neu-card rounded-3xl p-8 text-center space-y-2 text-xs font-bold text-[#68758A] dark:text-[#94A3B8]">
              No saved QR codes yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredHistory.map((item) => (
                <div key={item.id} className="neu-card rounded-2xl p-3 space-y-2.5">
                  <div className="flex items-center gap-3">
                    {item.previewDataUrl && (
                      <img
                        src={item.previewDataUrl}
                        alt={item.name}
                        className="w-14 h-14 rounded-xl neu-inset-sm p-1 object-contain shrink-0 cursor-pointer"
                        onClick={() => handleLoadHistoryItem(item)}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                        {item.name}
                      </p>
                      <p className="text-[10px] font-bold uppercase text-[#2455C5] dark:text-[#7BA5FF]">
                        {item.type} • {item.sizePx}px • ECC {item.errorCorrectionLevel}
                      </p>
                      <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8] truncate">
                        {item.payload}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleLoadHistoryItem(item)}
                      className="neu-btn py-1.5 px-1 rounded-xl text-[10px] font-bold cursor-pointer"
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenameTarget({ id: item.id, value: item.name })}
                      className="neu-btn py-1.5 px-1 rounded-xl text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Rename</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleShareQr(
                          item.payload,
                          item.name,
                          item.fgColor,
                          item.bgColor,
                          item.sizePx,
                          item.errorCorrectionLevel
                        )
                      }
                      className="neu-btn py-1.5 px-1 rounded-xl text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Share2 className="w-3 h-3 text-emerald-600" />
                      <span>Share</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playTapSound();
                        setHistory(deleteGeneratedQrItem(item.id));
                      }}
                      className="neu-btn py-1.5 px-1 rounded-xl text-[10px] font-bold text-rose-600 flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {renameTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm neu-card rounded-3xl p-4 space-y-3">
            <h4 className="text-xs font-extrabold">Rename Saved QR</h4>
            <input
              type="text"
              value={renameTarget.value}
              onChange={(e) => setRenameTarget({ ...renameTarget, value: e.target.value })}
              className="w-full min-h-[42px] neu-inset rounded-2xl px-3 text-xs font-bold outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="neu-btn py-2.5 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = renameGeneratedQrItem(renameTarget.id, renameTarget.value);
                  setHistory(next);
                  setRenameTarget(null);
                  playSuccessSound();
                }}
                className="neu-btn-blue py-2.5 rounded-xl text-xs font-extrabold cursor-pointer"
              >
                Save Name
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
