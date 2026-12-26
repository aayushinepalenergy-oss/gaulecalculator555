/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — CALM, ZERO-TECHNICAL-LEAK REACT ERROR BOUNDARY
 * - Never displays raw error messages, stack traces, or technical codes.
 * - Matches GAULE Calculator's soft neumorphic UI instead of a scary red/black crash screen.
 * - Records redacted diagnostics privately in encrypted local storage.
 */

import React from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import {
  classifyError,
  getFriendlyMessage,
  privateDiagnosticLogger,
} from '../utils/errorSystem';

interface ErrorBoundaryState {
  hasError: boolean;
  friendlyMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, friendlyMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const classified = classifyError(error, 'react_render');
    return {
      hasError: true,
      friendlyMessage: classified.userMessage || getFriendlyMessage('unknown'),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (
      import.meta.env.DEV &&
      typeof window !== 'undefined' &&
      /Invalid hook call|Cannot read properties of null \(reading ['"]use(State|Effect|Ref|Context|Memo|Callback|Reducer)['"]\)/i.test(
        error?.message || ''
      )
    ) {
      try {
        const key = 'ghaule_dev_hook_reload_at';
        const lastReload = Number(window.sessionStorage.getItem(key) || '0');
        if (!lastReload || Date.now() - lastReload > 10_000) {
          window.sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {
        // Fall through to standard calm ErrorBoundary UI
      }
    }
    const classified = classifyError(error, 'react_render');
    privateDiagnosticLogger.record(error, 'react_error_boundary', classified, {
      hasComponentStack: Boolean(info?.componentStack),
    });
  }

  private handleSoftRecover = () => {
    this.setState({ hasError: false, friendlyMessage: '' });
  };

  private handleReload = () => {
    this.setState({ hasError: false, friendlyMessage: '' });
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#EAF0F8] dark:bg-[#151E2E] text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center p-5">
          <div className="max-w-sm w-full neu-card rounded-3xl p-6 space-y-5 text-center border border-[#2455C5]/15">
            <div className="w-14 h-14 mx-auto rounded-2xl neu-blue-panel text-white flex items-center justify-center shadow-md">
              <ShieldCheck className="w-7 h-7" />
            </div>

            <div className="space-y-2">
              <h1 className="text-base font-extrabold tracking-tight text-[#18243A] dark:text-[#EFF4FB]">
                GAULE Calculator
              </h1>
              <p className="text-sm font-semibold text-[#18243A] dark:text-[#EFF4FB] leading-relaxed">
                {this.state.friendlyMessage}
              </p>
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
                आपका सभी स्थानीय हिसाब और रिकॉर्ड मोबाइल में सुरक्षित रूप से सेव हैं।
              </p>
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="button"
                onClick={this.handleSoftRecover}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-2xl neu-btn-blue text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>दोबारा कोशिश करें</span>
              </button>
              <button
                type="button"
                onClick={this.handleReload}
                className="w-full min-h-[42px] py-2 px-4 rounded-2xl neu-btn text-[#18243A] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
              >
                ऐप रीलोड करें
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
