'use client';
import { useMemo, useState } from 'react';
import { suggestIcons } from '../lib/iconSuggest';
import { Icon } from '../primitives/Icon';

// shown before you search
const COMMON = [
  'shopping-basket', 'utensils', 'utensils-crossed', 'coffee', 'bike', 'car', 'car-taxi-front', 'fuel', 'plane',
  'bed-double', 'train-front', 'shopping-bag', 'shirt', 'smartphone', 'zap', 'plug-zap', 'droplets', 'flame', 'wifi',
  'house', 'key', 'building-2', 'house-plug', 'hand-helping', 'heart-pulse', 'pill', 'dumbbell', 'sparkles',
  'shield-check', 'clapperboard', 'tv', 'gamepad-2', 'music', 'repeat', 'graduation-cap', 'book-open', 'baby',
  'paw-print', 'users', 'gift', 'heart-handshake', 'landmark', 'scale', 'receipt', 'receipt-text', 'wrench',
  'trending-up', 'briefcase', 'wallet', 'percent', 'coins', 'key-round', 'badge-percent', 'rotate-ccw',
  'arrow-down-to-line', 'banknote', 'piggy-bank', 'circle',
];
const FOUND = 40; // icons a search shows at most

type Pick = { value: string; onPick: (icon: string) => void };

const label = (icon: string) => icon.replace(/-\d+$/, '').replaceAll('-', ' ');

function IconButtons({ icons, value, onPick, name }: Pick & { icons: string[]; name: string }) {
  return (
    <div className="icon-grid" role="radiogroup" aria-label={name}>
      {icons.map((i) => (
        <button key={i} type="button" role="radio" aria-checked={value === i} aria-label={label(i)} title={label(i)} className={value === i ? 'on' : ''} onClick={() => onPick(i)}>
          <Icon name={i} size={17} />
        </button>
      ))}
    </div>
  );
}

/** Icons that go with the name being typed; nothing when none fit. */
export function SuggestedIcons({ icons, ...pick }: Pick & { icons: string[] }) {
  if (!icons.length) return null;
  return (
    <div className="field">
      <label>Suggested icons</label>
      <IconButtons icons={icons} name="Suggested icons" {...pick} />
    </div>
  );
}

/** Every icon: the common ones, or what you search for. */
export function IconPicker({ value, onPick }: Pick) {
  const [q, setQ] = useState('');
  const text = q.trim();
  const found = useMemo(() => (text ? suggestIcons(text, FOUND) : null), [text]);
  const shown = found ?? (COMMON.includes(value) ? COMMON : [value, ...COMMON]);
  return (
    <div className="field">
      <label htmlFor="icon-search">Icon</label>
      <input
        id="icon-search"
        className="inp"
        type="search"
        autoComplete="off"
        placeholder="Search all icons, e.g. tractor"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} // searching mustn't save the form
        style={{ marginBottom: 10 }}
      />
      {shown.length ? <IconButtons icons={shown} name="Icon" value={value} onPick={onPick} /> : <div className="hint">No icon for “{text}”. Try another word in English.</div>}
    </div>
  );
}
