/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — LAZY IMAGE COMPONENT
 * Enforces native lazy loading, async decoding, explicit alt text, and fallback placeholder.
 */

import React, { useState } from 'react';
import { ImageOff } from 'lucide-react';

interface LazyImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  alt: string;
  fallbackText?: string;
  containerClassName?: string;
}

export const LazyImage: React.FC<LazyImageProps> = ({
  src,
  alt,
  fallbackText,
  className = '',
  containerClassName = '',
  loading = 'lazy',
  decoding = 'async',
  onError,
  onLoad,
  ...rest
}) => {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        role="img"
        aria-label={alt || fallbackText || 'Image unavailable'}
        className={`flex items-center justify-center bg-slate-200/70 dark:bg-slate-800/80 text-[#68758A] dark:text-[#94A3B8] ${containerClassName || className}`}
      >
        <ImageOff className="w-4 h-4 opacity-70" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt || 'GAULE Calculator image'}
      loading={loading}
      decoding={decoding}
      onLoad={(e) => {
        setLoaded(true);
        onLoad?.(e);
      }}
      onError={(e) => {
        setFailed(true);
        onError?.(e);
      }}
      className={`${className} transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-90'}`}
      {...rest}
    />
  );
};
