import { useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

interface FeedSelectProps<T extends string> {
  id: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
}

export function FeedSelect<T extends string>({ id, options, value, onChange }: FeedSelectProps<T>) {
  const selected = options.findIndex(([key]) => key === value);
  const [highlight, setHighlight] = useState<number | null>(null);
  const open = highlight !== null;
  const listRef = useRef<HTMLDivElement>(null);
  const listId = `${id}-options`;
  const labelId = `${id}-label`;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || list.getBoundingClientRect().bottom <= window.innerHeight) return;

    if (list.parentElement!.getBoundingClientRect().top >= list.offsetHeight + 8) {
      list.style.top = 'auto';
      list.style.bottom = 'calc(100% + 8px)';
    } else {
      list.scrollIntoView({ block: 'nearest' });
    }
  }, [open]);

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
      setHighlight(open ? (highlight + step + count) % count : selected);
    } else if (open && (key === 'Enter' || key === ' ')) {
      choose(highlight);
    } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const match = options.findIndex(([, label]) => label[0].toLowerCase() === key.toLowerCase());
      if (match === -1) return;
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
        aria-expanded={open}
        aria-labelledby={labelId}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${highlight}` : undefined}
        onKeyDown={handleKeyDown}
        onClick={(event) => {
          event.currentTarget.focus();
          setHighlight(open ? null : selected);
        }}
      >
        {options[selected][1]}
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
