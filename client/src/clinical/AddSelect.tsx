import { useRef, useState } from 'react';
import { changedByWheel } from '../wheel';

/**
 * A "+ add…" drop-down that adds the chosen item to a list (a service to a bill, an option to a line).
 * Fewer-clicks rule: the mouse wheel and the arrow keys only move through the items; a click on an item
 * or Enter adds it. (A plain select would add one item for every turn of the wheel.)
 */
export function AddSelect({
  options,
  onAdd,
  placeholder = '+ add…',
  className,
  title,
}: {
  options: { value: string; label: string }[];
  onAdd: (value: string) => void;
  placeholder?: string;
  className?: string;
  title?: string;
}) {
  const [value, setValue] = useState('');
  const lastKey = useRef(0);
  const add = (v: string) => {
    if (!v) return;
    onAdd(v);
    setValue('');
  };
  return (
    <select
      className={`add-select ${value ? 'pending' : ''} ${className ?? ''}`}
      value={value}
      title={title ?? 'Turn the mouse wheel or use the arrow keys to find an item, then click it or press Enter to add it'}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          if (value) {
            e.preventDefault();
            add(value);
          }
          return;
        }
        if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.length === 1) lastKey.current = Date.now();
      }}
      onChange={(e) => {
        const v = e.target.value;
        // moved by the wheel or the keyboard: show it, add it on Enter; picked with the mouse: add it now
        if (changedByWheel() || Date.now() - lastKey.current < 400) setValue(v);
        else add(v);
      }}
    >
      <option value="">{value ? '↵ Enter adds this' : placeholder}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
