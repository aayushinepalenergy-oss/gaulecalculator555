/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Strict Interface Separation Router
 *
 * Separates the Admin Dashboard and the Normal User Interface:
 * - Authorized Google Admin (`gaulecalculator@gmail.com` + verified Google Sign-In + `role === 'admin'`)
 *   routes into `super_admin_dashboard` (Admin Panel).
 * - Normal users route strictly into `user_dashboard` with zero Admin controls.
 * - Unauthorized direct Admin URL access (`/admin`, `/admin_panel`, `#/admin`, `?view=admin_panel`)
 *   routes into `access_denied` and never mounts AdminPanelView.
 */

import { UserProfile, UserRole } from '../types';
import { ADMIN_EMAIL } from './adminRoleManager';

export type AppInterfaceMode =
  | 'login'
  | 'super_admin_dashboard'
  | 'user_dashboard'
  | 'access_denied';

export interface RouteLocationLike {
  pathname?: string;
  hash?: string;
  search?: string;
}

const ADMIN_PATH_PATTERNS = [
  /^\/admin(?:\/|$)/i,
  /^\/admin[-_]?panel(?:\/|$)/i,
];

const ADMIN_HASH_PATTERNS = [
  /^#\/?admin(?:\/|$|\?)/i,
  /^#\/?admin[-_]?panel(?:\/|$|\?)/i,
];

export function isDirectAdminRouteUrl(locationLike?: RouteLocationLike | null): boolean {
  if (!locationLike) return false;
  const pathname = String(locationLike.pathname || '').trim();
  const hash = String(locationLike.hash || '').trim();
  const search = String(locationLike.search || '').trim();

  if (ADMIN_PATH_PATTERNS.some((re) => re.test(pathname))) {
    return true;
  }
  if (ADMIN_HASH_PATTERNS.some((re) => re.test(hash))) {
    return true;
  }
  if (search) {
    try {
      const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
      const view = (params.get('view') || '').trim().toLowerCase();
      const adminFlag = (params.get('admin') || '').trim().toLowerCase();
      if (view === 'admin' || view === 'admin_panel') {
        return true;
      }
      if (adminFlag === '1' || adminFlag === 'true') {
        return true;
      }
    } catch {
      // ignore malformed query strings
    }
  }
  return false;
}

export function resolveAppInterfaceMode(params: {
  allowAdminPlatform: boolean;
  user: UserProfile | null;
  userRole: UserRole;
  isSuperAdminSessionValid: boolean;
  requestedAdminRoute: boolean;
}): AppInterfaceMode {
  const {
    allowAdminPlatform,
    user,
    userRole,
    isSuperAdminSessionValid,
    requestedAdminRoute,
  } = params;

  const isVerifiedAdmin = Boolean(
    allowAdminPlatform &&
      user &&
      !user.isGuest &&
      !user.isAnonymous &&
      userRole === 'admin' &&
      isSuperAdminSessionValid &&
      String(user.email || '').trim().toLowerCase() === ADMIN_EMAIL
  );

  if (requestedAdminRoute) {
    return isVerifiedAdmin ? 'super_admin_dashboard' : 'access_denied';
  }

  if (!user) {
    return 'login';
  }

  if (isVerifiedAdmin) {
    return 'super_admin_dashboard';
  }

  return 'user_dashboard';
}
