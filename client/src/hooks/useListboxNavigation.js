import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const TYPEAHEAD_DEBOUNCE_MS = 600;

function defaultGetOptionValue(opt) {
  return opt?.value;
}

function defaultGetOptionLabel(opt) {
  if (!opt) return '';
  if (typeof opt.label === 'string') return opt.label;
  if (opt.child?.display_name) return String(opt.child.display_name);
  return opt.value !== undefined && opt.value !== null ? String(opt.value) : '';
}

function defaultIsOptionDisabled(opt) {
  return Boolean(opt?.disabled);
}

export function foldVietnameseText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

function optionMatchesTypeahead(foldedLabel, query) {
  if (!foldedLabel || !query) return false;
  if (foldedLabel.startsWith(query)) return true;
  if (foldedLabel.includes('/')) {
    const segments = foldedLabel.split('/');
    for (let i = 1; i < segments.length; i += 1) {
      const seg = segments[i];
      if (seg.startsWith(query) || seg.replace(/_/g, ' ').startsWith(query)) {
        return true;
      }
    }
  }
  return false;
}

function findMatchingOptionIndex(list, startIndex, query, getLabel, isDisabled) {
  const len = list.length;
  if (len === 0 || !query) return -1;
  for (let i = 0; i < len; i += 1) {
    const idx = (((startIndex + i) % len) + len) % len;
    const opt = list[idx];
    if (isDisabled(opt)) continue;
    const foldedLabel = foldVietnameseText(getLabel(opt)).trim();
    if (optionMatchesTypeahead(foldedLabel, query)) {
      return idx;
    }
  }
  return -1;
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
  getOptionLabel = defaultGetOptionLabel,
  isOptionDisabled = defaultIsOptionDisabled,
}) {
  const optionRefs = useRef([]);
  const typeaheadRef = useRef({ buffer: '', timer: null });
  const [activeIndex, setActiveIndex] = useState(-1);

  const clearTypeahead = useCallback(() => {
    if (typeaheadRef.current.timer !== null) {
      window.clearTimeout(typeaheadRef.current.timer);
      typeaheadRef.current.timer = null;
    }
    typeaheadRef.current.buffer = '';
  }, []);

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
    if (!open) {
      clearTypeahead();
    }
  }, [open, clearTypeahead]);

  useEffect(() => () => clearTypeahead(), [clearTypeahead]);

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
      clearTypeahead();
      const nextVal = getOptionValue(opt);
      if (nextVal !== selectedValue) {
        onSelectValue?.(nextVal);
      }
      closePopover({ restoreFocus: viaKeyboard, blurTrigger: !viaKeyboard });
    },
    [clearTypeahead, isOptionDisabled, getOptionValue, selectedValue, onSelectValue, closePopover]
  );

  const handleTriggerClick = useCallback(() => {
    clearTypeahead();
    const viaMouse = consumeTriggerClickViaMouse();
    if (open) {
      closePopover({ viaMouse });
    } else {
      openAt(undefined, { viaKeyboard: !viaMouse });
    }
  }, [clearTypeahead, consumeTriggerClickViaMouse, open, closePopover, openAt]);

  const handleKeyDown = useCallback(
    (event) => {
      if (disabled || options.length === 0) return;

      const isImeEvent =
        event.isComposing ||
        event.nativeEvent?.isComposing ||
        event.keyCode === 229 ||
        event.nativeEvent?.keyCode === 229 ||
        event.key === 'Process' ||
        event.key === 'Dead';

      if (isImeEvent) return;

      if (event.key === 'ArrowDown') {
        clearTypeahead();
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
        clearTypeahead();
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
        clearTypeahead();
        event.preventDefault();
        openedViaKeyboardRef.current = true;
        setActiveIndex(findNextEnabledIndex(options, 0, 1, isOptionDisabled));
        return;
      }

      if (event.key === 'End' && open) {
        clearTypeahead();
        event.preventDefault();
        openedViaKeyboardRef.current = true;
        setActiveIndex(findNextEnabledIndex(options, options.length - 1, -1, isOptionDisabled));
        return;
      }

      if (event.key === 'Tab' && open) {
        clearTypeahead();
        closePopover({ restoreFocus: false, blurTrigger: false });
        return;
      }

      const hasTypeaheadBuffer = typeaheadRef.current.buffer.length > 0;
      const isSpaceAsBufferChar = event.key === ' ' && hasTypeaheadBuffer;

      if (event.key === 'Enter' || (event.key === ' ' && !isSpaceAsBufferChar)) {
        clearTypeahead();
        event.preventDefault();
        if (!open) {
          openAt(undefined, { viaKeyboard: true });
        } else if (activeIndex >= 0 && options[activeIndex]) {
          selectOption(options[activeIndex], { viaKeyboard: true });
        }
        return;
      }

      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        typeof event.key === 'string' &&
        event.key.length === 1
      ) {
        const foldedKey = foldVietnameseText(event.key);
        if (!foldedKey) return;

        event.preventDefault();
        const prevBuffer = typeaheadRef.current.buffer;
        const nextBuffer = prevBuffer + foldedKey;
        const currentIdx = open ? activeIndex : selectedIndex;
        const searchStart =
          prevBuffer.length === 0 ? (currentIdx >= 0 ? currentIdx + 1 : 0) : Math.max(0, currentIdx);

        let matchIdx = findMatchingOptionIndex(
          options,
          searchStart,
          nextBuffer,
          getOptionLabel,
          isOptionDisabled
        );
        let committedBuffer = nextBuffer;

        const isRepeatedSingleChar =
          prevBuffer.length > 0 &&
          foldedKey !== ' ' &&
          foldedKey === prevBuffer[0] &&
          prevBuffer.split('').every((ch) => ch === foldedKey);

        if (matchIdx < 0 && isRepeatedSingleChar) {
          matchIdx = findMatchingOptionIndex(
            options,
            currentIdx >= 0 ? currentIdx + 1 : 0,
            foldedKey,
            getOptionLabel,
            isOptionDisabled
          );
          committedBuffer = foldedKey;
        }

        if (typeaheadRef.current.timer !== null) {
          window.clearTimeout(typeaheadRef.current.timer);
        }
        typeaheadRef.current.buffer = committedBuffer;
        typeaheadRef.current.timer = window.setTimeout(() => {
          typeaheadRef.current.buffer = '';
          typeaheadRef.current.timer = null;
        }, TYPEAHEAD_DEBOUNCE_MS);

        if (matchIdx >= 0) {
          if (!open) {
            openAt(matchIdx, { viaKeyboard: true });
          } else {
            openedViaKeyboardRef.current = true;
            setActiveIndex(matchIdx);
          }
        }
      }
    },
    [
      disabled,
      options,
      open,
      selectedIndex,
      activeIndex,
      getOptionLabel,
      isOptionDisabled,
      clearTypeahead,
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
