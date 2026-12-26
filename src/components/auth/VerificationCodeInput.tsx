import {
  useEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { cn } from '../../utils/format';

interface VerificationCodeInputProps {
  value: string;
  onChange: (value: string) => void;
  onComplete: (code: string) => void;
  length?: number;
  disabled?: boolean;
  error?: boolean;
  success?: boolean;
  autoFocus?: boolean;
}

export function VerificationCodeInput({
  value,
  onChange,
  onComplete,
  length = 6,
  disabled = false,
  error = false,
  success = false,
  autoFocus = true,
}: VerificationCodeInputProps) {
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const lastSubmittedRef = useRef<string>('');

  const digits = Array.from({ length }, (_, idx) => value[idx] ?? '');

  useEffect(() => {
    if (autoFocus && !disabled) {
      inputsRef.current[0]?.focus();
    }
  }, [autoFocus, disabled]);

  useEffect(() => {
    if (value.length < length) {
      lastSubmittedRef.current = '';
      return;
    }
    if (/^\d+$/.test(value) && value !== lastSubmittedRef.current && !disabled) {
      lastSubmittedRef.current = value;
      onComplete(value);
    }
  }, [value, length, disabled, onComplete]);

  const setDigitAt = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      onChange(next.join('').slice(0, length));
      return;
    }

    // Handle multi-digit typing / mobile autofill seamlessly.
    if (cleaned.length > 1) {
      const next = [...digits];
      for (let i = 0; i < cleaned.length && index + i < length; i += 1) {
        next[index + i] = cleaned[i];
      }
      const joined = next.join('').slice(0, length);
      onChange(joined);
      const nextFocus = Math.min(index + cleaned.length, length - 1);
      inputsRef.current[nextFocus]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    onChange(next.join('').slice(0, length));
    if (index < length - 1) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        e.preventDefault();
        setDigitAt(index, '');
      } else if (index > 0) {
        e.preventDefault();
        const next = [...digits];
        next[index - 1] = '';
        onChange(next.join(''));
        inputsRef.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputsRef.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < length - 1) {
      e.preventDefault();
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pasted) return;
    e.preventDefault();
    onChange(pasted);
    const focusIndex = Math.min(pasted.length, length - 1);
    inputsRef.current[focusIndex]?.focus();
  };

  return (
    <div
      className="flex items-center justify-between gap-2 sm:gap-2.5"
      role="group"
      aria-label={`${length}-digit verification code`}
    >
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputsRef.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${index + 1} of ${length}`}
          aria-invalid={error}
          disabled={disabled || success}
          value={digit}
          maxLength={length}
          onChange={(e) => setDigitAt(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.currentTarget.select()}
          className={cn(
            'h-12 w-full min-w-0 rounded-md border bg-canvas text-center font-mono text-[20px] font-semibold tabular-nums text-ink',
            'transition-colors duration-150 focus:outline-none focus:bg-surface',
            success
              ? 'border-status-ok bg-status-ok-bg/40 text-status-ok'
              : error
                ? 'border-status-err focus:border-status-err focus:ring-2 focus:ring-status-err/20'
                : 'border-line hover:border-line-strong focus:border-accent focus:ring-2 focus:ring-accent/20',
            'disabled:opacity-65 disabled:cursor-not-allowed',
          )}
        />
      ))}
    </div>
  );
}
