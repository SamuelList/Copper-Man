import {
  HANDED_NAMES,
  PACE_NAMES,
  useSettings,
  type Handed,
  type Pace,
} from '@state/settingsStore';
import type { ReactNode } from 'react';
import styles from './components.module.css';
import { Segmented } from './Segmented';
import { LookSpeedSwitch } from './ViewSwitch';

const ON_OFF = [
  { id: 'on', name: 'On' },
  { id: 'off', name: 'Off' },
] as const;
const PACES = (Object.keys(PACE_NAMES) as Pace[]).map((id) => ({ id, name: PACE_NAMES[id] }));
const HANDS = (Object.keys(HANDED_NAMES) as Handed[]).map((id) => ({
  id,
  name: HANDED_NAMES[id],
}));

/** One setting: what it is, a line on what it does, and the choice. */
function Setting({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <div className={styles.setting}>
      <div className={styles.settingText}>
        <strong>{title}</strong>
        <span>{note}</span>
      </div>
      {children}
    </div>
  );
}

function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange(value: boolean): void;
}) {
  return (
    <Segmented
      label={label}
      options={ON_OFF}
      value={value ? 'on' : 'off'}
      onChange={(id) => onChange(id === 'on')}
      compact
    />
  );
}

/**
 * The options that make the game easier to play: help finding your way, help facing your work,
 * a gentler school, and which thumb gets the buttons. (The camera has its own switch, because
 * it's the one people change mid-shift.) `touch` adds what only matters on a touch screen.
 */
export function SettingsList({ touch }: { touch: boolean }) {
  const { view, guide, aimAssist, pace, handed, change } = useSettings();
  return (
    <div className={styles.settings} data-testid="settings">
      <Setting title="Guide" note="Says what to do next, marks the way, and glints on scrap.">
        <Toggle label="Guide" value={guide} onChange={(on) => change({ guide: on })} />
      </Setting>
      <Setting
        title="Pace"
        note="Easygoing: slower to be noticed, longer shifts. From your next shift."
      >
        <Segmented
          label="Pace"
          options={PACES}
          value={pace}
          onChange={(id) => change({ pace: id })}
          compact
        />
      </Setting>
      {view === 'fps' && (
        <>
          <Setting title="Aim assist" note="First person: turn to face what you start working on.">
            <Toggle
              label="Aim assist"
              value={aimAssist}
              onChange={(on) => change({ aimAssist: on })}
            />
          </Setting>
          <Setting title="Look speed" note="How far a drag of the thumb or the mouse turns you.">
            <LookSpeedSwitch compact />
          </Setting>
        </>
      )}
      {touch && (
        <Setting title="Buttons" note="Which thumb gets the buttons; the other gets the stick.">
          <Segmented
            label="Buttons"
            options={HANDS}
            value={handed}
            onChange={(id) => change({ handed: id })}
            compact
          />
        </Setting>
      )}
    </div>
  );
}
