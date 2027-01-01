import { X } from 'lucide-react'
import { useId, useMemo, useState } from 'react'

export interface PickerOption {
  value: string
  label: string
  /** Extra text the search box matches (the employee ID); never shown. */
  search?: string | undefined
}

/**
 * Choose any number of people: type part of a name (or an employee ID) to narrow the list, tick the
 * ones wanted. Chosen people stay listed above the search so nothing is lost while filtering.
 */
export function PeoplePicker({
  label,
  options,
  value,
  onChange,
  isLoading = false,
  hint,
  emptyText = 'Nobody to choose from.',
}: {
  label: string
  options: readonly PickerOption[]
  value: readonly string[]
  onChange: (next: string[]) => void
  isLoading?: boolean
  hint?: string
  emptyText?: string
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const matches = useMemo(
    () => (needle ? options.filter((option) => `${option.label} ${option.search ?? ''}`.toLowerCase().includes(needle)) : options),
    [options, needle],
  )
  const chosen = options.filter((option) => value.includes(option.value))
  const toggle = (optionValue: string) =>
    onChange(value.includes(optionValue) ? value.filter((v) => v !== optionValue) : [...value, optionValue])

  return (
    <fieldset className="field people-picker" aria-label={label} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend className="field-label">
        {label}
        {value.length > 0 && <span className="field-hint"> · {value.length} chosen</span>}
      </legend>
      {chosen.length > 0 && (
        <ul className="chip-list" aria-label={`${label}: chosen`}>
          {chosen.map((option) => (
            <li key={option.value} className="chip">
              {option.label.split(' · ')[0]}
              <button type="button" className="chip-remove" aria-label={`Remove ${option.label.split(' · ')[0]}`} onClick={() => toggle(option.value)}>
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={`${id}-search`}
        type="search"
        className="input"
        placeholder="Search by name or employee ID"
        aria-label={`Search people for ${label}`}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault() // Enter in the search box must not submit the form
        }}
      />
      <div className="people-picker-list">
        {isLoading && <p className="field-hint">Loading people…</p>}
        {!isLoading && options.length === 0 && <p className="field-hint">{emptyText}</p>}
        {!isLoading && options.length > 0 && matches.length === 0 && <p className="field-hint">Nobody matches “{query.trim()}”.</p>}
        {matches.map((option) => (
          <label key={option.value} className="check">
            <input type="checkbox" checked={value.includes(option.value)} onChange={() => toggle(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {hint && <span className="field-hint">{hint}</span>}
    </fieldset>
  )
}
