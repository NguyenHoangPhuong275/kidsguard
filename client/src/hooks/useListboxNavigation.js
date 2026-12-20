import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

function defaultGetOptionValue(opt) {
  return opt?.value;
}

function defaultIsOptionDisabled(opt) {
  return Boolean(opt?.disabled);
}

export function findNextEnabledIndex(list, startIndex, step, isDisabled = defaultIsOptionDisabled) {
  const len = list.length;
  if (len === 0) return -1;
  for (let i = 0; i < len; i += 1) {
    const idx = (((startIndex + step * i) % len) + len) % len;
    if (!isDisabled(list[idx])) return idx;
  }
  return -1;
}

export function useListboxNavigation({
  options = [],
  selectedValue = '',
  selectedIndex = -1,
  disabled = false,
  open = false,
  rendered = true,
  openPopover,
  closePopover,
  openedViaKeyboardRef,
  consumeTriggerClickViaMouse,
  onSelectValue,
  getOptionValue = defaultGetOptionValue,
  isOptionDisabled = defaultIsOptionDisabled,
}) {
  const optionRefs = useRef([]);
  const [activeIndex, setActiveIndex] = useState(-1);

  useLayoutEffect(() => {
    optionRefs.current.length = options.length;
  }, [options.length]);

  useEffect(() => {
    setActiveIndex((prev) => {
      if (options.length === 0) return -1;
      if (prev >= options.length) return options.length - 1;
      return prev;
    });
  }, [options.length]);

  useEffect(() => {
    if (!rendered) {
      setActiveIndex(-1);
    }
  }, [rendered]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const node = optionRefs.current[activeIndex];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex]);

  const resetActiveIndex = useCallback(() => {
    setActiveIndex(-1);
  }, []);

  const openAt = useCallback(
    (initialIndex, { viaKeyboard = false } = {}) => {
      if (disabled || options.length === 0) return;
      const startIdx =
        typeof initialIndex === 'number'
          ? initialIndex
          : selectedIndex >= 0 && !isOptionDisabled(options[selectedIndex])
            ? selectedIndex
            : findNextEnabledIndex(options, 0, 1, isOptionDisabled);

      if (openPopover({ viaKeyboard })) {
        setActiveIndex(startIdx);
      }
    },
    [disabled, options, selectedIndex, isOptionDisabled, openPopover]
  );

  const selectOption = useCallback(
    (opt, { viaKeyboard = false } = {}) => {
      if (!opt || isOptionDisabled(opt)) return;
      const nextVal = getOptionValue(opt);
      if (nextVal !== selectedValue) {
        onSelectValue?.(nextVal);
      }
      closePopover({ restoreFocus: viaKeyboard, blurTrigger: !viaKeyboard });
    },
    [isOptionDisabled, getOptionValue, selectedValue, onSelectValue, closePopover]
  );

  const handleTriggerClick = useCallback(() => {
    const viaMouse = consumeTriggerClickViaMouse();
    if (open) {
      closePopover({ viaMouse });
    } else {
      openAt(undefined, { viaKeyboard: !viaMouse });
    }
  }, [consumeTriggerClickViaMouse, open, closePopover, openAt]);

  const handleKeyDown = useCallback(
    (event) => {
      if (disabled || options.length === 0) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!open) {
          const start = selectedIndex >= 0 ? selectedIndex : 0;
          openAt(findNextEnabledIndex(options, start, 1, isOptionDisabled), { viaKeyboard: true });
        } else {
          openedViaKeyboardRef.current = true;
          setActiveIndex((prev) => findNextEnabledIndex(options, prev + 1, 1, isOptionDisabled));
        }
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (!open) {
          const start = selectedIndex >= 0 ? selectedIndex : options.length - 1;
          openAt(findNextEnabledIndex(options, start, -1, isOptionDisabled), { viaKeyboard: true });
        } else {
          openedViaKeyboardRef.current = true;
          setActiveIndex((prev) =>
            findNextEnabledIndex(
              options,
              prev <= 0 ? options.length - 1 : prev - 1,
              -1,
              isOptionDisabled
            )
          );
        }
        return;
      }

      if (event.key === 'Home' && open) {
        event.preventDefault();
        openedViaKeyboardRef.current = true;
        setActiveIndex(findNextEnabledIndex(options, 0, 1, isOptionDisabled));
        return;
      }

      if (event.key === 'End' && open) {
        event.preventDefault();
        openedViaKeyboardRef.current = true;
        setActiveIndex(findNextEnabledIndex(options, options.length - 1, -1, isOptionDisabled));
        return;
      }

      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (!open) {
          openAt(undefined, { viaKeyboard: true });
        } else if (activeIndex >= 0 && options[activeIndex]) {
          selectOption(options[activeIndex], { viaKeyboard: true });
        }
        return;
      }

      if (event.key === 'Tab' && open) {
        closePopover({ restoreFocus: false, blurTrigger: false });
      }
    },
    [
      disabled,
      options,
      open,
      selectedIndex,
      activeIndex,
      isOptionDisabled,
      openAt,
      openedViaKeyboardRef,
      selectOption,
      closePopover,
    ]
  );

  return {
    optionRefs,
    activeIndex,
    setActiveIndex,
    resetActiveIndex,
    selectOption,
    handleTriggerClick,
    handleKeyDown,
  };
}
