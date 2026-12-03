import { guideArrow } from '@state/guidance';
import { useEffect, useRef } from 'react';
import styles from './goal.module.css';
import { useGoal } from './hooks';

/**
 * The guide's suggestion: a few words on what to do next, how far it is, and an arrow that
 * points the way (up the screen is straight ahead in first person). The arrow follows the game
 * frame by frame without re-rendering: it reads the direction the engine last wrote.
 */
export function GoalChip({ className }: { className?: string }) {
  const goal = useGoal();
  const arrow = useRef<HTMLSpanElement>(null);
  const shown = goal !== null;

  useEffect(() => {
    if (!shown) return;
    let frame = 0;
    let last: number | null | undefined;
    /** Where the arrow points, counted in whole turns so it always swings the short way. */
    let pointing = 0;
    const turn = () => {
      frame = requestAnimationFrame(turn);
      const el = arrow.current;
      const angle = guideArrow.angle;
      if (!el || angle === last) return;
      last = angle;
      el.dataset.pointing = String(angle !== null);
      if (angle === null) return;
      pointing += Math.atan2(Math.sin(angle - pointing), Math.cos(angle - pointing));
      el.style.transform = `rotate(${pointing.toFixed(3)}rad)`;
    };
    frame = requestAnimationFrame(turn);
    return () => cancelAnimationFrame(frame);
  }, [shown]);

  if (!goal) return null;
  return (
    <div
      className={[styles.goal, className].filter(Boolean).join(' ')}
      data-kind={goal.kind}
      data-testid="goal"
    >
      <span ref={arrow} className={styles.arrow} data-pointing="false" aria-hidden>
        <svg viewBox="0 0 16 16" width="14" height="14">
          <path d="M8 1.5 13.5 13 8 10 2.5 13Z" fill="currentColor" />
        </svg>
      </span>
      <span className={styles.text}>{goal.text}</span>
      {goal.steps !== null && goal.steps > 0 && (
        <span className={styles.steps}>
          {goal.steps} {goal.steps === 1 ? 'step' : 'steps'}
        </span>
      )}
    </div>
  );
}
