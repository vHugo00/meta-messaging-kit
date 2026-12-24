import type { ReactNode, Ref } from 'react'

interface ButtonProps {
  children: ReactNode
  onClick: () => void
  kind?: 'primary' | 'quiet' | 'plain'
  /** Stays focusable: `disabled` would drop the keyboard focus while something runs. */
  unavailable?: boolean
  /** For a button that opens and closes something below it. */
  expanded?: boolean
  ref?: Ref<HTMLButtonElement> | undefined
}

export function Button(props: ButtonProps) {
  const { children, onClick, kind = 'quiet', unavailable = false, expanded, ref } = props
  return (
    <button
      ref={ref}
      type="button"
      className={`button button-${kind}`}
      aria-disabled={unavailable}
      aria-expanded={expanded}
      onClick={() => {
        if (!unavailable) onClick()
      }}
    >
      {children}
    </button>
  )
}
