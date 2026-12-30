import { useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

interface FeedSelectProps<T extends string> {
  id: string;
  options: ReadonlyArray<readonly [value: T, label: string, searchText?: string]>;
  value: T;
  placeholder?: string;
  searchPlaceholder?: string;
  required?: boolean;
  onChange: (value: T) => void;
  onOptionHover?: (value: T) => void;
  onOpen?: () => void;
}

export function FeedSelect<T extends string>({
  id, options, value, placeholder, searchPlaceholder, required, onChange, onOptionHover, onOpen,
}: FeedSelectProps<T>) {
  const selected = options.findIndex(([key]) => key === value);
  const initialHighlight = Math.max(0, selected);
  const [highlight, setHighlight] = useState<number | null>(null);
  const open = highlight !== null;
  const [query, setQuery] = useState('');
  const terms = query.trim().toLowerCase().split(/\s+/);
  const visible = terms[0] ? options.filter(([, label, text = label]) => {
    const candidate = text.toLowerCase();
    return terms.every(term => candidate.includes(term));
  }) : options;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const search = useRef({ text: '', time: 0 });
  const listId = `${id}-options`;
  const labelId = `${id}-label`;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      search.current.text = '';
      if (inputRef.current === document.activeElement) inputRef.current?.select();
      return;
    }

    // Keep long lists inside the viewport without scrolling the page.
    const { top, bottom } = list.parentElement!.getBoundingClientRect();
    const below = window.innerHeight - bottom;
    const above = list.offsetHeight + 16 > below && top > below;
    if (above) {
      list.style.top = 'auto';
      list.style.bottom = 'calc(100% + 8px)';
    }
    list.style.setProperty('--available-height', `${Math.max(0, (above ? top : below) - 16)}px`);
  }, [open]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (highlight !== null && list && list.scrollHeight > list.clientHeight) {
      list.children[highlight]?.scrollIntoView({ block: 'nearest' });
    }
  }, [highlight, query]);

  function close() {
    setHighlight(null);
    setQuery('');
  }

  function choose(index: number) {
    if (!visible[index]) return;
    close();
    onChange(visible[index][0]);
  }

  function highlightOption(index: number, notifyHover = false) {
    if (!open) onOpen?.();
    if (notifyHover && highlight !== index) onOptionHover?.(visible[index][0]);
    setHighlight(index);
  }

  // Keep focus on the trigger so Escape and Tab leave the selection intact.
  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    const count = visible.length;
    if (key === 'Escape' && open) close();
    else if (!count) return;
    else if (key === 'Home' && !query) highlightOption(0, true);
    else if (key === 'End' && !query) highlightOption(count - 1, true);
    else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const step = key === 'ArrowDown' ? 1 : -1;
      highlightOption(open ? (highlight + step + count) % count : initialHighlight, true);
    } else if (key === 'Enter' || (!searchPlaceholder && key === ' ')) {
      if (open) choose(highlight);
      else highlightOption(initialHighlight);
    } else if (!searchPlaceholder && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Match a label prefix or a numeric value, including zero-padded month keys.
      const find = (text: string) => {
        const isDigits = /^\d+$/.test(text);
        return options.findIndex(([value, label]) =>
          label.toLowerCase().startsWith(text) || (isDigits && /^\d+$/.test(value) && Number(value) === Number(text)),
        );
      };
      const prefix = open && event.timeStamp - search.current.time < 600 ? search.current.text : '';
      let text = prefix + key.toLowerCase();
      let match = find(text);
      if (match === -1 && prefix) {
        text = key.toLowerCase();
        match = find(text);
      }
      if (match === -1) return;
      search.current = { text, time: event.timeStamp };
      highlightOption(match, true);
    } else {
      return;
    }
    event.preventDefault();
  }

  const trigger = {
    id,
    role: 'combobox',
    'aria-required': required,
    'aria-expanded': open,
    'aria-labelledby': labelId,
    'aria-controls': open ? listId : undefined,
    'aria-activedescendant': open && visible[highlight] ? `${listId}-${highlight}` : undefined,
    onKeyDown: handleKeyDown,
  };
  const label = options[selected]?.[1] ?? placeholder;
  const chevron = <ChevronDown className="ui-icon" aria-hidden="true" />;

  return (
    <div
      className="feed-select"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      {searchPlaceholder ? (
        <>
          <input
            {...trigger}
            ref={inputRef}
            autoComplete="off"
            aria-autocomplete="list"
            placeholder={searchPlaceholder}
            value={open ? query : label ?? ''}
            onFocus={() => highlightOption(initialHighlight)}
            onClick={() => { if (!open) highlightOption(initialHighlight); }}
            onChange={(event) => {
              setQuery(event.target.value);
              highlightOption(0);
            }}
          />
          {chevron}
        </>
      ) : (
        <button
          {...trigger}
          type="button"
          onClick={(event) => {
            event.currentTarget.focus();
            if (open) close();
            else highlightOption(initialHighlight);
          }}
        >
          {label}
          {chevron}
        </button>
      )}
      {open && (
        <div
          ref={listRef}
          id={listId}
          className="feed-options"
          role="listbox"
          aria-labelledby={labelId}
          onMouseDown={(event) => event.preventDefault()}
        >
          {!visible.length && <div role="option" aria-disabled="true">No matches</div>}
          {visible.map(([key, label], index) => (
            <button
              key={key}
              type="button"
              role="option"
              id={`${listId}-${index}`}
              tabIndex={-1}
              aria-selected={value === key}
              className={highlight === index ? 'is-highlighted' : undefined}
              onPointerEnter={() => onOptionHover?.(key)}
              onPointerMove={() => {
                if (highlight !== index) {
                  setHighlight(index);
                  onOptionHover?.(key);
                }
              }}
              onClick={() => choose(index)}
            >
              {label}
              {value === key && <Check className="ui-icon" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
