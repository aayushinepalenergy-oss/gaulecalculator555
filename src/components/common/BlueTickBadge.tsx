/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Official Blue Tick Verification Badge
 * Strictly rendered ONLY when an account is approved by the verified Super Admin
 * (`blueTick === true && verificationStatus === 'approved'`).
 */

import React from 'react';
import { UserProfile, ManagedUserAccountRecord } from '../../types';

export function hasOfficialBlueTick(
  user?: Pick<UserProfile | ManagedUserAccountRecord, 'blueTick' | 'verificationStatus'> | null
): boolean {
  return Boolean(user?.blueTick === true && user?.verificationStatus === 'approved');
}

interface BlueTickBadgeProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  label?: string;
  className?: string;
}

const SIZE_MAP: Record<NonNullable<BlueTickBadgeProps['size']>, string> = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-6 h-6',
};

export const BlueTickBadge: React.FC<BlueTickBadgeProps> = ({
  size = 'sm',
  showLabel = false,
  label = 'Verified Official Account',
  className = '',
}) => {
  const iconSize = SIZE_MAP[size];
  return (
    <span
      className={`inline-flex items-center gap-1 shrink-0 ${className}`}
      title={label}
      aria-label={label}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        className={iconSize}
        role="img"
        aria-hidden="true"
      >
        <path
          d="M12 2L14.85 3.85L18.2 3.55L19.45 6.7L22.25 8.55L21.55 11.85L22.25 15.15L19.45 17L18.2 20.15L14.85 19.85L12 21.7L9.15 19.85L5.8 20.15L4.55 17L1.75 15.15L2.45 11.85L1.75 8.55L4.55 6.7L5.8 3.55L9.15 3.85L12 2Z"
          fill="#1D9BF0"
        />
        <path
          d="M8.75 12.1L10.95 14.3L15.55 9.7"
          stroke="#FFFFFF"
          strokeWidth="2.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {showLabel && (
        <span className="text-[11px] font-bold text-[#0F6CBD] dark:text-[#60A5FA]">
          {label}
        </span>
      )}
    </span>
  );
};
