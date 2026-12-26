import { useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

interface FeedSelectProps<T extends string> {
  id: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  placeholder?: string;
  required?: boolean;
  onChange: (value: T) => void;
}

export function FeedSelect<T extends string>({
  id, options, value, placeholder, required, onChange,
}: FeedSelectProps<T>) {
  const selected = options.findIndex(([key]) => key === value);
  const initialHighlight = Math.max(0, selected);
  const [highlight, setHighlight] = useState<number | null>(null);
  const open = highlight !== null;
  const listRef = useRef<HTMLDivElement>(null);
  const search = useRef({ text: '', time: 0 });
  const listId = `${id}-options`;
  const labelId = `${id}-label`;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      search.current.text = '';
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
    list.style.maxHeight = `${Math.max(0, (above ? top : below) - 16)}px`;
  }, [open]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (highlight !== null && list && list.scrollHeight > list.clientHeight) {
      list.children[highlight]?.scrollIntoView({ block: 'nearest' });
    }
  }, [highlight]);

  function choose(index: number) {
    setHighlight(null);
    onChange(options[index][0]);
  }

  // Keep focus on the trigger so Escape and Tab leave the selection intact.
  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    const { key } = event;
    const count = options.length;
    if (key === 'Escape' && open) setHighlight(null);
    else if (key === 'Home') setHighlight(0);
    else if (key === 'End') setHighlight(count - 1);
    else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const step = key === 'ArrowDown' ? 1 : -1;
      setHighlight(open ? (highlight + step + count) % count : initialHighlight);
    } else if (open && (key === 'Enter' || key === ' ')) {
      choose(highlight);
    } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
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
      setHighlight(match);
    } else {
      return;
    }
    event.preventDefault();
  }

  return (
    <div
      className="feed-select"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHighlight(null);
      }}
    >
      <button
        type="button"
        id={id}
        role="combobox"
        aria-required={required}
        aria-expanded={open}
        aria-labelledby={labelId}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${highlight}` : undefined}
        onKeyDown={handleKeyDown}
        onClick={(event) => {
          event.currentTarget.focus();
          setHighlight(open ? null : initialHighlight);
        }}
      >
        {options[selected]?.[1] ?? placeholder}
        <ChevronDown className="ui-icon" aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={listRef}
          id={listId}
          className="feed-options"
          role="listbox"
          aria-labelledby={labelId}
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.map(([key, label], index) => (
            <button
              key={key}
              type="button"
              role="option"
              id={`${listId}-${index}`}
              tabIndex={-1}
              aria-selected={value === key}
              className={highlight === index ? 'is-highlighted' : undefined}
              onPointerMove={() => setHighlight(index)}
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
