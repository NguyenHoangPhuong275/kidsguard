import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import '../../styles/components/segmented-control.css';

export function SegmentedControl({
  options = [],
  value,
  onChange,
  ariaLabel,
  className = '',
  itemClassName = '',
  activeItemClassName = '',
}) {
  const groupRef = useRef(null);
  const btnRefs = useRef([]);
  const prevIndexRef = useRef(null);
  const [thumb, setThumb] = useState({ left: 0, width: 0, animated: false });

  const activeIndex = options.findIndex((opt) => opt.value === value);
  const optionsKey = options.map((opt) => `${String(opt.value)}:${String(opt.label)}`).join('|');

  btnRefs.current.length = options.length;

  const measure = useCallback(
    (animated) => {
      const container = groupRef.current;
      const activeBtn = activeIndex >= 0 ? btnRefs.current[activeIndex] : null;
      if (!container || !activeBtn) {
        setThumb((prev) =>
          prev.left === 0 && prev.width === 0 ? prev : { left: 0, width: 0, animated: false }
        );
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const btnRect = activeBtn.getBoundingClientRect();
      const borderLeft = container.clientLeft || 0;
      const left = Math.round((btnRect.left - containerRect.left - borderLeft) * 100) / 100;
      const width = Math.round(btnRect.width * 100) / 100;

      setThumb((prev) => {
        if (prev.left === left && prev.width === width && prev.animated === animated) {
          return prev;
        }
        return { left, width, animated };
      });
    },
    [activeIndex, optionsKey]
  );

  useLayoutEffect(() => {
    const container = groupRef.current;
    if (!container) return undefined;

    let alive = true;
    const isSelectionChange =
      prevIndexRef.current !== null && prevIndexRef.current !== activeIndex;
    prevIndexRef.current = activeIndex;

    measure(isSelectionChange);

    const snapMeasure = () => {
      if (alive) measure(false);
    };

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(snapMeasure);
    }

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', snapMeasure);
      return () => {
        alive = false;
        window.removeEventListener('resize', snapMeasure);
      };
    }

    const observer = new ResizeObserver(snapMeasure);
    observer.observe(container);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [activeIndex, measure]);

  const isSliding = thumb.width > 0;
  const groupClasses = ['kds-segment', isSliding ? 'kds-segment--sliding' : '', className]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={groupRef} className={groupClasses} role="group" aria-label={ariaLabel}>
      {isSliding && (
        <span
          className={`kds-segment__thumb ${thumb.animated ? 'kds-segment__thumb--animated' : ''}`.trim()}
          style={{
            transform: `translateX(${thumb.left}px)`,
            width: `${thumb.width}px`,
          }}
          aria-hidden="true"
        />
      )}
      {options.map((opt, index) => {
        const isActive = opt.value === value;
        const btnClasses = [
          'kds-segment__btn',
          isActive ? 'kds-segment__btn--active' : '',
          itemClassName,
          isActive ? activeItemClassName : '',
        ]
          .filter(Boolean)
          .join(' ');

        return (
          <button
            key={opt.value !== undefined && opt.value !== null ? String(opt.value) : `idx-${index}`}
            ref={(el) => {
              btnRefs.current[index] = el;
            }}
            type="button"
            aria-pressed={isActive}
            className={btnClasses}
            onClick={() => onChange?.(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
