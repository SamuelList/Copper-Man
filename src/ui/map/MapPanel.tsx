import type { FloorPlan } from '@core/systems/floorPlan';
import { useSettings } from '@state/settingsStore';
import { useShiftStore } from '@state/shiftStore';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import { Button, Panel } from '../components';
import { drawPlan, MIN_TILE, roomAtPoint, seenBounds, tileSize } from './drawPlan';
import styles from './map.module.css';

/** Sharper than this buys nothing on a map, and a phone's canvas has a size limit. */
const MAX_DPR = 3;

/** What the marks mean; each is listed only once there's one of them on the map. */
const LEGEND: readonly {
  key: string;
  label: string;
  shown(plan: FloorPlan, guide: boolean): boolean;
}[] = [
  { key: 'you', label: 'You', shown: () => true },
  { key: 'van', label: 'Your van', shown: (p) => p.van !== null },
  { key: 'ready', label: 'Scrap', shown: (p) => p.fixtures.some((f) => f.state === 'ready') },
  { key: 'spent', label: 'Stripped', shown: (p) => p.fixtures.some((f) => f.state === 'spent') },
  {
    key: 'beyond',
    label: 'Too advanced',
    shown: (p) => p.fixtures.some((f) => f.state === 'beyond'),
  },
  { key: 'locked', label: 'Locked', shown: (p) => p.doors.some((d) => d.locked && !d.security) },
  {
    key: 'security',
    label: 'Security door',
    shown: (p) => p.doors.some((d) => d.locked && d.security),
  },
  { key: 'coworker', label: 'Coworker', shown: (p) => p.coworker !== null },
  { key: 'route', label: 'The guide’s way', shown: (p, guide) => guide && p.route.length > 1 },
];

/**
 * The school as far as you've explored it: where you are, the van, what's left to strip and
 * which doors are locked. Looked at with the shift paused, so it's drawn once.
 *
 * On a wide screen all of it fits. On a phone held upright it's bigger than its window: it
 * opens on where you stand, and you drag it about. Tap a room for its name.
 */
export function MapPanel({ onMenu, onResume }: { onMenu(): void; onResume(): void }) {
  const controller = useShiftStore((s) => s.controller);
  const here = useShiftStore((s) => s.snapshot?.roomName ?? '');
  const guide = useSettings((s) => s.guide);
  // (The shift stands still while this is open, so one look at it is enough.)
  const [plan] = useState(() => controller?.floorPlan() ?? null);
  /** The part of it there's anything on: that's what is drawn (in tiles). */
  const [crop] = useState(() => plan && seenBounds(plan));
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** CSS pixels per tile, once the window has been measured. */
  const [tile, setTile] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const centred = useRef(false);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !crop) return;
    const measure = () => {
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      const size = tileSize(crop.w, crop.h, el.clientWidth, el.clientHeight);
      // A whole number of device pixels, so neighbouring tiles meet exactly.
      setTile(Math.max(1, Math.floor(Math.max(MIN_TILE, size) * dpr)) / dpr);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [crop]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !plan || !crop || tile === null) return;
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const t = Math.round(tile * dpr);
    el.width = crop.w * t;
    el.height = crop.h * t;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const font = getComputedStyle(el).fontFamily || 'sans-serif';
    drawPlan(ctx, plan, crop, t, { dpr, font, guide });
  }, [plan, crop, tile, guide]);

  // Open on where you are, if the map is bigger than its window.
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !plan || !crop || tile === null || centred.current) return;
    centred.current = true;
    el.scrollLeft = (plan.player.x - crop.col) * tile - el.clientWidth / 2;
    el.scrollTop = (plan.player.y - crop.row) * tile - el.clientHeight / 2;
  }, [plan, crop, tile]);

  if (!plan || !crop) {
    return (
      <Panel className={styles.map}>
        <p className={styles.where}>There&apos;s no map to show yet.</p>
        <div className={styles.buttons}>
          <Button variant="primary" onClick={onResume} autoFocus>
            Resume
          </Button>
        </div>
      </Panel>
    );
  }

  const pick = (e: MouseEvent<HTMLCanvasElement>) => {
    if (tile === null) return;
    const box = e.currentTarget.getBoundingClientRect();
    const room = roomAtPoint(
      plan,
      crop.col + (e.clientX - box.left) / tile,
      crop.row + (e.clientY - box.top) / tile,
    );
    setPicked(room?.name ?? null);
  };

  return (
    <Panel className={styles.map}>
      <div className={styles.head}>
        <h2>Map</h2>
        <p className={styles.where} data-testid="map-where" aria-live="polite">
          {picked ? (
            <strong>{picked}</strong>
          ) : (
            <>
              You&apos;re in <strong>{here}</strong>
            </>
          )}
          <span> · {Math.round(plan.explored * 100)}% explored</span>
        </p>
      </div>
      <div
        ref={viewport}
        className={styles.viewport}
        style={{ '--cols': plan.cols, '--rows': plan.rows } as CSSProperties}
        data-testid="map-view"
      >
        <div
          className={styles.sheet}
          style={tile === null ? undefined : { width: crop.w * tile, height: crop.h * tile }}
        >
          <canvas
            ref={canvas}
            onClick={pick}
            role="img"
            aria-label={`Map of the school: ${plan.rooms.map((r) => r.name).join(', ')}`}
            data-testid="map"
          />
          {tile !== null && (
            <span
              className={styles.you}
              style={{
                left: (plan.player.x - crop.col) * tile,
                top: (plan.player.y - crop.row) * tile,
              }}
              aria-hidden
            />
          )}
        </div>
      </div>
      <ul className={styles.legend} aria-label="Legend">
        {LEGEND.filter((item) => item.shown(plan, guide)).map((item) => (
          <li key={item.key}>
            <span className={styles.key} data-key={item.key} aria-hidden />
            {item.label}
          </li>
        ))}
      </ul>
      <div className={styles.buttons}>
        <Button onClick={onMenu}>Menu</Button>
        <Button variant="primary" onClick={onResume} autoFocus>
          Resume
        </Button>
      </div>
    </Panel>
  );
}
