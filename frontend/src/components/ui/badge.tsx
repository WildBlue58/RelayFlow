import type { HTMLAttributes } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/utils'

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium leading-tight border whitespace-nowrap',
  {
    variants: {
      tone: {
        neutral: 'bg-[var(--surface-subtle)] text-[var(--ink-secondary)] border-[var(--line)]',
        accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]',
        ok: 'bg-[var(--ok-soft)] text-[var(--ok)] border-[var(--ok-border)]',
        warn: 'bg-[var(--warn-soft)] text-[var(--warn)] border-[var(--warn-border)]',
        danger: 'bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger-border)]',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
)

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />
}
