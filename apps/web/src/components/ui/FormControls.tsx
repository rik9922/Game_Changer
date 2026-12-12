import {
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId
} from 'react';

interface BaseFieldProps {
  label?: string;
  hint?: string;
  error?: string | null;
}

export interface TextFieldProps extends BaseFieldProps, InputHTMLAttributes<HTMLInputElement> {}

export function TextField({ label, hint, error, id, className = '', ...rest }: TextFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className={`cip-field ${className}`.trim()}>
      {label && (
        <label htmlFor={fieldId} className="cip-field-label">
          {label}
        </label>
      )}
      <input
        id={fieldId}
        className={`cip-input ${error ? 'cip-input-error' : ''}`.trim()}
        aria-invalid={Boolean(error)}
        {...rest}
      />
      {error && (
        <span className="cip-field-error" role="alert">
          {error}
        </span>
      )}
      {!error && hint && <span className="cip-field-hint">{hint}</span>}
    </div>
  );
}

export interface SelectFieldProps extends BaseFieldProps, SelectHTMLAttributes<HTMLSelectElement> {
  children: ReactNode;
}

export function SelectField({
  label,
  hint,
  error,
  id,
  className = '',
  children,
  ...rest
}: SelectFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className={`cip-field ${className}`.trim()}>
      {label && (
        <label htmlFor={fieldId} className="cip-field-label">
          {label}
        </label>
      )}
      <select
        id={fieldId}
        className={`cip-input ${error ? 'cip-input-error' : ''}`.trim()}
        aria-invalid={Boolean(error)}
        {...rest}
      >
        {children}
      </select>
      {error && (
        <span className="cip-field-error" role="alert">
          {error}
        </span>
      )}
      {!error && hint && <span className="cip-field-hint">{hint}</span>}
    </div>
  );
}

export interface TextareaFieldProps
  extends BaseFieldProps,
    TextareaHTMLAttributes<HTMLTextAreaElement> {}

export function TextareaField({
  label,
  hint,
  error,
  id,
  className = '',
  ...rest
}: TextareaFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className={`cip-field ${className}`.trim()}>
      {label && (
        <label htmlFor={fieldId} className="cip-field-label">
          {label}
        </label>
      )}
      <textarea
        id={fieldId}
        className={`cip-input cip-textarea ${error ? 'cip-input-error' : ''}`.trim()}
        aria-invalid={Boolean(error)}
        {...rest}
      />
      {error && (
        <span className="cip-field-error" role="alert">
          {error}
        </span>
      )}
      {!error && hint && <span className="cip-field-hint">{hint}</span>}
    </div>
  );
}

export function SearchInput({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={`cip-search-wrap ${className}`.trim()}>
      <svg
        width="13"
        height="13"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="cip-search-icon"
      >
        <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.6" />
        <path d="M11 11L14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <input type="search" className="cip-search-input" {...rest} />
    </div>
  );
}
