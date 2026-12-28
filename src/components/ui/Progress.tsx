import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';

interface ProgressBarProps {
  /** Porcentaje de 0 a 100. */
  value: number;
  size?: 'xs' | 'sm' | 'md';
  /** Etiqueta accesible; si se omite, la barra es decorativa. */
  label?: string;
  className?: string;
}

export function ProgressBar({ value, size = 'sm', label, className }: ProgressBarProps) {
  const clamped = Math.min(100, Math.max(0, value));
  const a11y = label
    ? { role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(clamped) }
    : { 'aria-hidden': true as const };
  return (
    <span className={cn('progress', `progress--${size}`, className)} {...a11y}>
      <span className="progress__bar" style={{ width: `${clamped}%` }} />
    </span>
  );
}

interface ProgressRingProps {
  value: number;
  size?: number;
  stroke?: number;
  label?: string;
  children?: ReactNode;
}

export function ProgressRing({ value, size = 64, stroke = 5, label, children }: ProgressRingProps) {
  const clamped = Math.min(100, Math.max(0, value));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dash = (clamped / 100) * circumference;
  return (
    <span
      className="progress-ring"
      style={{ width: size, height: size }}
      role={label ? 'progressbar' : undefined}
      aria-label={label}
      aria-valuemin={label ? 0 : undefined}
      aria-valuemax={label ? 100 : undefined}
      aria-valuenow={label ? Math.round(clamped) : undefined}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--line-strong)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference - dash}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      {children && <span className="progress-ring__label">{children}</span>}
    </span>
  );
}
