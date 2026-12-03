import { bagTotal } from '@core/systems/bag';
import { useInputMode } from '@state/inputMode';
import { useSettings } from '@state/settingsStore';
import { useShiftStore } from '@state/shiftStore';
import { useState } from 'react';
import { Button, Kbd, Panel } from '../components';
import { Confirm } from '../components/Confirm';
import { SettingsList } from '../components/Settings';
import { ViewSwitch } from '../components/ViewSwitch';
import { units } from '../format';
import { MapPanel } from '../map/MapPanel';
import styles from './screens.module.css';

/**
 * Over the paused game: the pause menu, and from it (or straight from the game) the map and
 * the settings.
 */
export function PauseOverlay() {
  const setPaused = useShiftStore((s) => s.setPaused);
  const controller = useShiftStore((s) => s.controller);
  const map = useShiftStore((s) => s.map);
  const showMap = useShiftStore((s) => s.showMap);
  const carried = useShiftStore((s) => (s.snapshot ? bagTotal(s.snapshot.bag) : 0));
  const touch = useInputMode((s) => s.mode === 'touch');
  const firstPerson = useSettings((s) => s.view === 'fps');
  const leftHanded = useSettings((s) => s.handed === 'left');
  const [settings, setSettings] = useState(false);
  /** Asking whether to really clock out. */
  const [leaving, setLeaving] = useState(false);
  if (map) {
    return (
      <div className={styles.overlay} role="dialog" aria-label="Map">
        <MapPanel onMenu={() => showMap(false)} onResume={() => setPaused(false)} />
      </div>
    );
  }
  if (settings) {
    return (
      <div className={styles.overlay} role="dialog" aria-label="Settings">
        <Panel className={styles.pauseBox}>
          <h2 className={styles.heading}>Settings</h2>
          <ViewSwitch fill />
          <SettingsList touch={touch} />
          <Button variant="primary" onClick={() => setSettings(false)} autoFocus>
            Back
          </Button>
        </Panel>
      </div>
    );
  }
  const [stickSide, lookSide] = leftHanded ? ['right', 'left'] : ['left', 'right'];
  return (
    <div className={styles.overlay} role="dialog" aria-label="Paused">
      <Panel className={styles.pauseBox}>
        <h2 className={styles.heading}>Paused</h2>
        <Button variant="primary" onClick={() => setPaused(false)} autoFocus>
          Resume
        </Button>
        <Button onClick={() => showMap(true)}>Map</Button>
        <Button onClick={() => setSettings(true)}>Settings</Button>
        {leaving ? (
          <Confirm
            question={
              carried > 0
                ? `Clock out now? The ${units(carried)} of scrap in your bag goes unsold. What you've sold is yours.`
                : "Clock out now? The shift ends here. What you've sold is yours."
            }
            yes="Clock out"
            no="Keep working"
            onYes={() => {
              setPaused(false);
              controller?.clockOut();
            }}
            onNo={() => setLeaving(false)}
          />
        ) : (
          <Button variant="danger" onClick={() => setLeaving(true)}>
            Clock out early
          </Button>
        )}
        <ViewSwitch fill />
        {touch ? (
          <p className={styles.pauseHelp}>
            Drag on the {stickSide} to walk. Hold 🏃 to sprint and ✋ to scrap, unlock and sell, or
            tap them and they stay on by themselves. Tap gadgets to use them, and Map to see where
            you&apos;ve been.
            {firstPerson && ` Drag on the ${lookSide} to look around.`}
          </p>
        ) : (
          <p className={styles.pauseHelp}>
            <Kbd>WASD</Kbd> move · <Kbd>Shift</Kbd> sprint · <Kbd>E</Kbd> interact · <Kbd>Q</Kbd>{' '}
            ability · <Kbd>1</Kbd>-<Kbd>3</Kbd> gadgets · <Kbd>M</Kbd> map · <Kbd>V</Kbd> view ·{' '}
            <Kbd>Esc</Kbd> pause
            {firstPerson && (
              <>
                <br />
                Click the game to look with the mouse, or turn with <Kbd>←</Kbd> <Kbd>→</Kbd>
              </>
            )}
          </p>
        )}
      </Panel>
    </div>
  );
}
