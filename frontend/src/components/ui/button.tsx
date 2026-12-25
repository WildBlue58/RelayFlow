import type { ButtonHTMLAttributes } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/utils'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors duration-150 cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        primary:
          'bg-[var(--accent)] text-white border border-[var(--accent)] hover:bg-[var(--accent-hover)] active:bg-[#193BB0]',
        secondary:
          'bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)] hover:bg-[var(--surface-subtle)] hover:border-[var(--line-strong)]',
        subtle:
          'bg-[var(--surface-subtle)] text-[var(--ink-secondary)] border border-transparent hover:bg-[#E7EBF0] hover:text-[var(--ink)]',
        ghost:
          'bg-transparent text-[var(--ink-secondary)] border border-transparent hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]',
        warning:
          'bg-[var(--warn)] text-white border border-[var(--warn)] hover:bg-[#B45309]',
        dangerOutline:
          'bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger-border)] hover:bg-[#FEE2E2]',
      },
      size: {
        sm: 'h-7 px-2.5 text-[12px]',
        md: 'h-[34px] px-3.5 text-[13px]',
        lg: 'h-[38px] px-4 text-[13.5px]',
        icon: 'h-[34px] w-[34px] p-0',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'md',
    },
  },
)

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return (
    <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  )
}
