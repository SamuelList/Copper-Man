import { DEFAULT_LEVEL_ID, LEVELS } from '@core/level/levels';
import type { ShiftConfig, ShiftSummary } from '@core/session/types';
import { randomSeed } from '@core/util/rng';
import { GameView } from '@game/GameView';
import { useAppStore } from '@state/appStore';
import { useCareerStore } from '@state/careerStore';
import { useSettings } from '@state/settingsStore';
import { useShiftStore } from '@state/shiftStore';
import { useCallback, useState } from 'react';
import { useWakeLock } from '../hooks/useWakeLock';
import { Hud } from '../hud/Hud';
import { PauseOverlay } from './PauseOverlay';
import styles from './screens.module.css';

/**
 * Shown while the school is being built (and again if the graphics have to be started over):
 * the page can't respond for that moment, and a frozen menu would look like a crash.
 */
function LoadingCover({ done, again }: { done: boolean; again: boolean }) {
  const [gone, setGone] = useState(false);
  if (gone && done) return null;
  return (
    <div
      className={styles.loading}
      data-done={done}
      role="status"
      aria-live="polite"
      onTransitionEnd={() => setGone(done)}
    >
      {!done && (
        <>
          <span className={styles.spinner} aria-hidden />
          {again ? 'One moment…' : 'Clocking in…'}
        </>
      )}
    </div>
  );
}

export function ShiftScreen() {
  const go = useAppStore((s) => s.go);
  const applyShiftResult = useCareerStore((s) => s.applyShiftResult);
  const paused = useShiftStore((s) => s.paused);
  const over = useShiftStore((s) => s.result !== null);
  // Lying low takes patience; the phone shouldn't lock while the player waits.
  useWakeLock(!paused && !over);
  /** Is there a picture yet, and has there been one before (this is a restart)? */
  const [view, setView] = useState({ ready: false, shown: false });
  const onReady = useCallback(
    (ready: boolean) => setView((v) => ({ ready, shown: v.shown || ready })),
    [],
  );

  // Built once per mount (App keys this screen by shift), so the game never restarts mid-shift.
  const [config] = useState<ShiftConfig>(() => {
    const career = useCareerStore.getState();
    return {
      level: LEVELS.get(DEFAULT_LEVEL_ID),
      characterId: career.characterId ?? 'dalton',
      ownedUpgrades: [...career.ownedUpgrades],
      skills: [...career.skills],
      inventory: { ...career.inventory },
      workerLevel: career.level,
      explored: career.explored[DEFAULT_LEVEL_ID],
      day: career.day,
      warnings: career.warnings,
      seed: randomSeed(),
      // (Read once: changing the pace mid-shift waits for the next one.)
      easygoing: useSettings.getState().pace === 'easygoing',
    };
  });

  const onShiftEnd = useCallback(
    (summary: ShiftSummary) => {
      applyShiftResult(summary);
      go(summary.fired ? 'fired' : 'summary');
    },
    [applyShiftResult, go],
  );

  return (
    <div className={styles.shift}>
      <GameView
        config={config}
        onShiftEnd={onShiftEnd}
        onReady={onReady}
        className={styles.gameHost}
      />
      <Hud />
      {paused && <PauseOverlay />}
      <LoadingCover done={view.ready} again={view.shown} />
    </div>
  );
}
