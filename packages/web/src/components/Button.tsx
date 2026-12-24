import type { ReactNode } from 'react'

interface ButtonProps {
  children: ReactNode
  onClick: () => void
  kind?: 'primary' | 'quiet' | 'plain'
  /** Stays focusable: `disabled` would drop the keyboard focus while something runs. */
  unavailable?: boolean
}

export function Button({ children, onClick, kind = 'quiet', unavailable = false }: ButtonProps) {
  return (
    <button
      type="button"
      className={`button button-${kind}`}
      aria-disabled={unavailable}
      onClick={() => {
        if (!unavailable) onClick()
      }}
    >
      {children}
    </button>
  )
}
