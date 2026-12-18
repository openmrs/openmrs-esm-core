import React, { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { TextInput } from '@carbon/react';
import styles from './verification-code-input.scss';

interface VerificationCodeInputProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  label?: React.ReactNode;
  helperText?: React.ReactNode;
  invalid?: boolean;
  invalidText?: React.ReactNode;
  autoFocus?: boolean;
}

const VerificationCodeInput: React.FC<VerificationCodeInputProps> = ({
  value,
  onChange,
  length = 6,
  disabled = false,
  label,
  helperText,
  invalid = false,
  invalidText,
  autoFocus = true,
}) => {
  const { t } = useTranslation();
  const baseId = useId();
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const helperId = `${baseId}-helper`;
  const errorId = `${baseId}-error`;
  const describedBy =
    [invalid && invalidText ? errorId : null, helperText ? helperId : null].filter(Boolean).join(' ') || undefined;

  const digitsArray = Array.from({ length }, (_, index) => value[index] ?? '');

  // Handle typing and browser/OS autofill
  const handleCodeInputChange = (event: React.ChangeEvent<HTMLInputElement>, index: number) => {
    const raw = event.target.value;
    const digits = raw.replace(/\D/g, '');
    const existing = digitsArray[index];

    if (digits.length === 0) {
      if (raw === '' && index < value.length) {
        onChange(value.slice(0, index) + value.slice(index + 1));
      }
      return;
    }

    if (existing && raw.length > digits.length && digits === existing) {
      return;
    }

    if (digits.length === 1 || (existing && digits.length === 2)) {
      const char = existing && digits.length === 2 ? (digits[0] === existing ? digits[1] : digits[0]) : digits[0];
      const clampedIndex = Math.min(index, value.length);
      const nextValue = (value.slice(0, clampedIndex) + char + value.slice(clampedIndex + 1)).slice(0, length);
      onChange(nextValue);
      inputRefs.current[Math.min(clampedIndex + 1, length - 1)]?.focus();
      return;
    }

    const nextValue = digits.slice(0, length);
    onChange(nextValue);
    inputRefs.current[Math.min(nextValue.length, length - 1)]?.focus();
  };

  // Handle backspace and arrow key navigation
  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key === 'Backspace') {
      if (!digitsArray[index] && index > 0) {
        inputRefs.current[index - 1]?.focus();
      }
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowRight' && index < length - 1) {
      event.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  };

  // Handle copy and paste to allow pasting the entire code
  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (disabled) {
      return;
    }

    const pastedData = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pastedData) {
      return;
    }

    onChange(pastedData);
    inputRefs.current[Math.min(pastedData.length, length - 1)]?.focus();
  };

  return (
    <fieldset className={styles.wrapper} disabled={disabled}>
      <legend className={styles.label}>{label ?? t('enterCode', 'Enter the code from your authenticator app')}</legend>
      <div className={styles.otpContainer} onPaste={handlePaste}>
        {digitsArray.map((digit, index) => (
          <TextInput
            className={styles.otpInput}
            key={index}
            id={`${baseId}-otp-input-${index}`}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            autoFocus={autoFocus && index === 0}
            value={digit}
            disabled={disabled}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            labelText={t('digitLabel', 'Digit {{number}}', { number: index + 1 })}
            hideLabel
            ref={(el: HTMLInputElement | null) => {
              inputRefs.current[index] = el;
            }}
            onChange={(event) => handleCodeInputChange(event, index)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            onFocus={(event) => event.target.select()}
          />
        ))}
      </div>
      {helperText && (
        <div id={helperId} className={styles.helperText}>
          {helperText}
        </div>
      )}
      {invalid && invalidText && (
        <div id={errorId} className={styles.invalidText} role="alert">
          {invalidText}
        </div>
      )}
    </fieldset>
  );
};

export default VerificationCodeInput;
