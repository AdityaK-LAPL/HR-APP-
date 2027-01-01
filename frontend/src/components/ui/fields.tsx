import { forwardRef, useId, useRef, useState, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

interface FieldChrome {
  label: string
  error?: string | undefined
  hint?: string
  required?: boolean
}

function Chrome({
  id,
  label,
  error,
  hint,
  required,
  children,
}: FieldChrome & { id: string; children: ReactNode }) {
  const message = error ?? hint
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {label}
        {required && (
          <span className="required" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {message && (
        <span id={`${id}-message`} className={error ? 'field-error' : 'field-hint'} role={error ? 'alert' : undefined}>
          {message}
        </span>
      )}
    </div>
  )
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, FieldChrome {}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, hint, required, className = '', id, rows = 4, ...props },
  ref,
) {
  const generated = useId()
  const fieldId = id ?? generated
  return (
    <Chrome id={fieldId} label={label} error={error} hint={hint} required={required ?? false}>
      <textarea
        ref={ref}
        id={fieldId}
        rows={rows}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ?? hint ? `${fieldId}-message` : undefined}
        className={`input textarea ${className}`}
        {...props}
      />
    </Chrome>
  )
})

export interface SelectOption {
  value: string
  label: string
  /** Extra text a search matches (an employee ID); never shown. Giving it to options makes a long list searchable. */
  search?: string | undefined
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement>, FieldChrome {
  options: readonly SelectOption[]
  /** Adds a first, empty option with this text (e.g. "No project"). */
  placeholder?: string
}

/** A list of people gets a search box once it is long enough to be tedious to scroll. */
const SEARCH_FROM = 6

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, error, hint, required, className = '', id, options, placeholder, ...props },
  ref,
) {
  const generated = useId()
  const fieldId = id ?? generated
  const inner = useRef<HTMLSelectElement | null>(null)
  const [query, setQuery] = useState('')
  const [keep, setKeep] = useState('')
  const searchable = options.length >= SEARCH_FROM && options.some((option) => option.search !== undefined)
  const needle = query.trim().toLowerCase()
  // The chosen person always stays in the list, whatever is typed: their value is read from the
  // element itself when typing starts, so it works for controlled and react-hook-form fields alike.
  const shown = searchable && needle ? options.filter((option) => option.value === keep || `${option.label} ${option.search ?? ''}`.toLowerCase().includes(needle)) : options
  const setRefs = (node: HTMLSelectElement | null) => {
    inner.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }
  return (
    <Chrome id={fieldId} label={label} error={error} hint={hint} required={required ?? false}>
      {searchable && (
        <input
          type="search"
          className="input"
          style={{ marginBottom: 6 }}
          placeholder="Type a name or employee ID"
          aria-label={`Search ${label}`}
          value={query}
          onChange={(event) => {
            setKeep(inner.current?.value ?? '')
            setQuery(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault() // must not submit a surrounding form
          }}
        />
      )}
      <select
        ref={setRefs}
        id={fieldId}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ?? hint ? `${fieldId}-message` : undefined}
        className={`input select ${className}`}
        {...props}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {shown.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {searchable && needle && shown.length === 0 && <span className="field-hint">Nobody matches “{query.trim()}”.</span>}
    </Chrome>
  )
})
