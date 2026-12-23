import React from 'react';
import { Language } from '../types';

interface OfflineIndicatorProps {
  language: Language;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = () => {
  // Pure offline mode: operating without internet is the normal state, so no warning banner is shown.
  return null;
};
