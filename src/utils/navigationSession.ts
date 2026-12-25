/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Persistent Active Tool & Navigation History Session
 *
 * Ensures the active tool/view and back-navigation history survive temporary
 * interruptions (WebView recreation, onRenderProcessGone, browser reload)
 * while NEVER navigating away to Home during background sync, auth token
 * refresh, connectivity toggles, or idle waiting.
 */

import { ALL_CALCULATORS } from '../data/calculatorList';
import { ToolCategory } from '../types';

export const NAV_SESSION_STORAGE_KEY = 'ghaule_active_nav_session_v1';
const MAX_NAV_HISTORY = 30;

const STATIC_VIEWS = new Set([
  'home',
  'tools',
  'notebook',
  'notebook_dudh',
  'notebook_car',
  'history',
  'recycle_bin',
  'data_manager_dashboard',
  'version_history',
  'connected_devices',
  'storage_monitor',
  'backup_restore',
  'data_migration',
  'settings',
  'privacy',
  'hamro_pasal',
  'admin_panel',
]);

const VALID_TOOL_IDS = new Set(ALL_CALCULATORS.map((c) => c.id));
const VALID_CATEGORIES = new Set<ToolCategory>([
  'all',
  'milk',
  'shop',
  'finance',
  'construction',
  'dates',
  'utilities',
]);

export interface NavigationSessionState {
  currentView: string;
  navHistory: string[];
  goldSilverInitialMetal: 'gold' | 'silver';
  toolsCategoryFilter: ToolCategory;
  ownerUid: string | null;
  updatedAt: number;
}

export function createDefaultNavigationSession(
  ownerUid: string | null = null
): NavigationSessionState {
  return {
    currentView: 'home',
    navHistory: ['home'],
    goldSilverInitialMetal: 'gold',
    toolsCategoryFilter: 'all',
    ownerUid,
    updatedAt: Date.now(),
  };
}

export function isValidAppView(view: unknown, allowAdmin = false): view is string {
  if (typeof view !== 'string' || !view.trim()) return false;
  if (view === 'admin_panel') return allowAdmin;
  if (STATIC_VIEWS.has(view)) return true;
  if (view.startsWith('tool_')) {
    const toolId = view.slice('tool_'.length);
    return VALID_TOOL_IDS.has(toolId);
  }
  return false;
}

export function sanitizeNavigationSession(
  raw: unknown,
  options?: { expectedUid?: string | null; allowAdmin?: boolean }
): NavigationSessionState {
  const expectedUid = options?.expectedUid ?? null;
  const allowAdmin = options?.allowAdmin ?? false;

  if (!raw || typeof raw !== 'object') {
    return createDefaultNavigationSession(expectedUid);
  }

  const parsed = raw as Partial<NavigationSessionState>;

  // Strictly isolate sessions between different signed-in accounts
  const storedOwner = parsed.ownerUid ?? null;
  if (
    expectedUid &&
    storedOwner &&
    storedOwner !== expectedUid &&
    !storedOwner.startsWith('guest_')
  ) {
    return createDefaultNavigationSession(expectedUid);
  }

  const currentView = isValidAppView(parsed.currentView, allowAdmin)
    ? parsed.currentView
    : 'home';

  const rawHistory = Array.isArray(parsed.navHistory) ? parsed.navHistory : [];
  const filteredHistory: string[] = [];
  for (const item of rawHistory) {
    if (!isValidAppView(item, allowAdmin)) continue;
    if (filteredHistory[filteredHistory.length - 1] !== item) {
      filteredHistory.push(item);
    }
  }

  if (filteredHistory.length === 0) {
    filteredHistory.push('home');
  }
  if (filteredHistory[0] !== 'home') {
    filteredHistory.unshift('home');
  }
  if (filteredHistory[filteredHistory.length - 1] !== currentView) {
    filteredHistory.push(currentView);
  }

  const boundedHistory =
    filteredHistory.length > MAX_NAV_HISTORY
      ? ['home', ...filteredHistory.slice(-(MAX_NAV_HISTORY - 1))]
      : filteredHistory;

  const goldSilverInitialMetal: 'gold' | 'silver' =
    parsed.goldSilverInitialMetal === 'silver' ? 'silver' : 'gold';

  const toolsCategoryFilter: ToolCategory = VALID_CATEGORIES.has(
    parsed.toolsCategoryFilter as ToolCategory
  )
    ? (parsed.toolsCategoryFilter as ToolCategory)
    : 'all';

  return {
    currentView,
    navHistory: boundedHistory,
    goldSilverInitialMetal,
    toolsCategoryFilter,
    ownerUid: expectedUid ?? storedOwner,
    updatedAt: Number(parsed.updatedAt) || Date.now(),
  };
}

export function pushNavigationView(
  state: { currentView: string; navHistory: string[] },
  targetView: string
): { currentView: string; navHistory: string[] } {
  if (targetView === 'home') {
    return {
      currentView: 'home',
      navHistory: ['home'],
    };
  }

  if (targetView === state.currentView) {
    return state;
  }

  const baseHistory =
    state.navHistory.length > 0 ? [...state.navHistory] : ['home'];
  if (baseHistory[baseHistory.length - 1] !== targetView) {
    baseHistory.push(targetView);
  }

  const bounded =
    baseHistory.length > MAX_NAV_HISTORY
      ? ['home', ...baseHistory.slice(-(MAX_NAV_HISTORY - 1))]
      : baseHistory;

  return {
    currentView: targetView,
    navHistory: bounded,
  };
}

export function popNavigationView(state: {
  currentView: string;
  navHistory: string[];
}): { currentView: string; navHistory: string[] } {
  if (state.currentView === 'admin_panel') {
    return {
      currentView: 'home',
      navHistory: ['home'],
    };
  }

  if (state.navHistory.length > 1) {
    const nextHistory = state.navHistory.slice(0, -1);
    const prev = nextHistory[nextHistory.length - 1] || 'home';
    return {
      currentView: prev,
      navHistory: nextHistory.length > 0 ? nextHistory : ['home'],
    };
  }

  return {
    currentView: 'home',
    navHistory: ['home'],
  };
}

export function resetNavigationToHome(): {
  currentView: string;
  navHistory: string[];
} {
  return {
    currentView: 'home',
    navHistory: ['home'],
  };
}

export function restoreNavigationSession(options?: {
  expectedUid?: string | null;
  allowAdmin?: boolean;
}): NavigationSessionState {
  if (typeof window === 'undefined') {
    return createDefaultNavigationSession(options?.expectedUid ?? null);
  }

  try {
    const raw =
      window.sessionStorage?.getItem(NAV_SESSION_STORAGE_KEY) ||
      window.localStorage?.getItem(NAV_SESSION_STORAGE_KEY);
    if (!raw) {
      return createDefaultNavigationSession(options?.expectedUid ?? null);
    }
    const parsed = JSON.parse(raw);
    return sanitizeNavigationSession(parsed, options);
  } catch {
    return createDefaultNavigationSession(options?.expectedUid ?? null);
  }
}

export function persistNavigationSession(state: NavigationSessionState): void {
  if (typeof window === 'undefined') return;
  try {
    const payload = JSON.stringify({
      ...state,
      updatedAt: Date.now(),
    });
    window.sessionStorage?.setItem(NAV_SESSION_STORAGE_KEY, payload);
    window.localStorage?.setItem(NAV_SESSION_STORAGE_KEY, payload);
  } catch {
    // Ignore WebStorage quota or private-mode failures
  }
}

export function clearNavigationSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(NAV_SESSION_STORAGE_KEY);
    window.localStorage?.removeItem(NAV_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}
