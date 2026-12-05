import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

// 3 full 0-9 cycles give the reel room to land up to two turns ahead.
const REEL = '012345678901234567890123456789'.split('');

interface DigitReelProps {
  digit: number;
  delay: number;
  reduceMotion: boolean;
  trigger: string;
}

const DigitReel: React.FC<DigitReelProps> = ({ digit, delay, reduceMotion, trigger }) => {
  const positionRef = useRef(digit);
  const [offset, setOffset] = useState(digit);
  const [animating, setAnimating] = useState(false);
  const lastTriggerRef = useRef(trigger);

  useEffect(() => {
    if (lastTriggerRef.current === trigger) return;
    lastTriggerRef.current = trigger;
    if (reduceMotion) {
      positionRef.current = digit;
      setOffset(digit);
      setAnimating(false);
      return;
    }
    const target = 20 + digit;
    if (target !== positionRef.current) {
      positionRef.current = target;
      setOffset(target);
      setAnimating(true);
    }
  }, [digit, reduceMotion, trigger]);

  const handleTransitionEnd = () => {
    if (!animating) return;
    setAnimating(false);
    positionRef.current = digit;
    setOffset(digit);
  };

  return (
    <span className="inline-block h-[1em] overflow-hidden">
      <span
        className="block"
        style={{
          transform: `translateY(-${offset}em)`,
          transition: animating
            ? `transform 700ms ease-out ${delay}ms`
            : 'none',
        }}
        onTransitionEnd={handleTransitionEnd}
      >
        {REEL.map((d, index) => (
          <span key={index} className="block h-[1em] leading-none">
            {d}
          </span>
        ))}
      </span>
    </span>
  );
};

interface SlotPriceProps {
  value: number;
  className?: string;
}

export const SlotPrice: React.FC<SlotPriceProps> = ({ value, className }) => {
  const reduceMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );
  const formatted = value.toFixed(2);
  return (
    <span className={className} aria-live="polite">
      <span className="sr-only">{formatted} RON</span>
      <span aria-hidden="true" className="inline-flex items-baseline tabular-nums">
        {formatted.split('').map((char, index) =>
          /\d/.test(char) ? (
            <DigitReel
              key={index - formatted.length}
              digit={Number(char)}
              delay={index * 60}
              reduceMotion={reduceMotion}
              trigger={formatted}
            />
          ) : (
            <span key={index - formatted.length}>{char}</span>
          ),
        )}
      </span>
    </span>
  );
};
