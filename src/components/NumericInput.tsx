import { useEffect, useState } from 'react';

interface NumericInputProps {
  value: number;
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  testId?: string;
  ariaLabel?: string;
  suffix?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * 数字输入框：输入过程中保留本地草稿，失焦或回车时才提交，
 * 避免受控 number input 在小数点输入时被立即重置。
 */
export function NumericInput({
  value,
  onCommit,
  min,
  max,
  step = 0.1,
  testId,
  ariaLabel,
  suffix,
  disabled,
  className = '',
}: NumericInputProps) {
  const display = Number.isFinite(value) ? String(Math.round(value * 100) / 100) : '0';
  const [draft, setDraft] = useState(display);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(display);
  }, [display, focused]);

  const commit = () => {
    const parsed = Number(draft);
    if (draft.trim() !== '' && Number.isFinite(parsed)) {
      onCommit(parsed);
    } else {
      setDraft(display);
    }
  };

  return (
    <div className="relative">
      <input
        type="number"
        inputMode="decimal"
        aria-label={ariaLabel}
        data-testid={testId}
        value={draft}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onFocus={(event) => {
          setFocused(true);
          event.currentTarget.select();
        }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          setFocused(false);
          commit();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
          if (event.key === 'Escape') {
            setDraft(display);
            setFocused(false);
            event.currentTarget.blur();
          }
        }}
        className={`field py-1.5 text-xs tabular-nums disabled:cursor-not-allowed disabled:opacity-50 ${
          suffix ? 'pr-8' : ''
        } ${className}`}
      />
      {suffix && (
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-zinc-500">
          {suffix}
        </span>
      )}
    </div>
  );
}