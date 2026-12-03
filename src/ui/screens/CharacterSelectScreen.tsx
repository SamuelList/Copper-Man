import { ABILITIES } from '@core/content/abilities';
import { CHARACTERS } from '@core/content/characters';
import { useAppStore } from '@state/appStore';
import { useCareerStore } from '@state/careerStore';
import { useState, type CSSProperties } from 'react';
import { Button, StatBar } from '../components';
import { Confirm } from '../components/Confirm';
import { css, money } from '../format';
import styles from './screens.module.css';

const TRADE_LABEL = { plumbing: 'Plumber', hvac: 'HVAC tech' } as const;

/** Two taps (or clicks) on the same card this close together hire that worker. */
const DOUBLE_TAP_MS = 450;

/**
 * Tells a second tap on the same thing from a tap on something else, or one long after the
 * first. Counted here rather than left to the browser's double-click: that also fires when the
 * first tap of the pair was the one that opened this screen, which would hire whoever happened
 * to be under a thumb that tapped twice.
 */
function doubleTaps(withinMs: number) {
  let last: { id: string; at: number } | null = null;
  return (id: string): boolean => {
    const now = performance.now();
    const again = last !== null && last.id === id && now - last.at < withinMs;
    last = again ? null : { id, at: now };
    return again;
  };
}

export function CharacterSelectScreen() {
  const [selected, setSelected] = useState<string>(CHARACTERS.all[0]!.id);
  const startCareer = useCareerStore((s) => s.startCareer);
  const career = useCareerStore();
  const { go, startShift } = useAppStore();
  const chosen = CHARACTERS.get(selected);
  const [tappedTwice] = useState(() => doubleTaps(DOUBLE_TAP_MS));
  /** A career in progress is replaced by a new hire: that's asked about first. */
  const replacing = career.active && !career.fired;
  const [asking, setAsking] = useState(false);

  const start = (id: string) => {
    startCareer(id);
    startShift();
  };

  const hire = (id: string) => {
    if (!replacing) return start(id);
    setSelected(id);
    setAsking(true);
  };

  /**
   * `byPointer` is false for a click that came from the keyboard (Enter or Space on the card):
   * those only ever choose. A held key repeats faster than any double tap.
   */
  const pick = (id: string, byPointer: boolean) => {
    if (byPointer && tappedTwice(id)) hire(id);
    else {
      setSelected(id);
      setAsking(false);
    }
  };

  return (
    <main className={[styles.screen, styles.hub].join(' ')}>
      <h1 className={styles.heading}>Pick your worker</h1>
      <p className={styles.subtitle} style={{ margin: '0.25rem auto 0' }}>
        Stats are Speed, Repair and Carry. Matching your trade to a fixture speeds up scrapping.
      </p>
      <div className={styles.cards} role="radiogroup" aria-label="Characters">
        {CHARACTERS.all.map((c) => {
          const ability = c.abilityId ? ABILITIES.get(c.abilityId) : null;
          const accent = css(c.color);
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={selected === c.id}
              className={[styles.charCard, selected === c.id && styles.charSelected]
                .filter(Boolean)
                .join(' ')}
              style={{ '--accent': accent } as CSSProperties}
              onClick={(e) => pick(c.id, e.detail > 0)}
            >
              <div style={{ display: 'flex', gap: '0.9rem', alignItems: 'center' }}>
                <div className={styles.avatar} aria-hidden />
                <div>
                  <h2 className={styles.charName}>{c.name}</h2>
                  <span className={styles.tag}>
                    {c.trade ? TRADE_LABEL[c.trade] : 'General labor'}
                  </span>
                </div>
              </div>
              <p className={styles.tagline}>{c.tagline}</p>
              <StatBar label="Speed" value={c.stats.speed} color={accent} />
              <StatBar label="Repair" value={c.stats.repair} color={accent} />
              <StatBar label="Carry" value={c.stats.carry} color={accent} />
              <div className={styles.ability}>
                {ability ? (
                  <>
                    <strong>
                      {ability.name} {ability.kind === 'active' ? '(active)' : '(passive)'}
                    </strong>
                    {ability.description}
                  </>
                ) : (
                  <>
                    <strong>No special ability</strong>
                    Biggest bag in the crew — fewer trips to the van.
                  </>
                )}
              </div>
            </button>
          );
        })}
      </div>
      <div className={styles.stickyActions}>
        {asking ? (
          <Confirm
            question={`Start over with ${chosen.name}? Your career so far (day ${career.day}, level ${career.level}, ${money(career.cash)}) is gone for good.`}
            yes="Start over"
            no="Keep my career"
            onYes={() => start(selected)}
            onNo={() => setAsking(false)}
          />
        ) : (
          <>
            <Button variant="ghost" onClick={() => go('title')}>
              Back
            </Button>
            <Button variant="primary" onClick={() => hire(selected)} className={styles.clockIn}>
              Hire {chosen.name} &amp; clock in
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
