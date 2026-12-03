import { Button } from './index';
import styles from './components.module.css';

interface Props {
  /** What's about to happen, and what it costs. */
  question: string;
  /** The way through (it's what can't be undone). */
  yes: string;
  /** The way out. It has the keyboard to begin with, so a stray Enter does no harm. */
  no: string;
  onYes(): void;
  onNo(): void;
}

/**
 * Asked in place of a button whose press can't be taken back. Part of the page rather than a
 * browser dialog: those are refused inside the frame the playable link runs in.
 */
export function Confirm({ question, yes, no, onYes, onNo }: Props) {
  return (
    <div className={styles.confirm} role="alertdialog" aria-label={question}>
      <p>{question}</p>
      <div>
        <Button onClick={onNo} autoFocus>
          {no}
        </Button>
        <Button variant="danger" onClick={onYes}>
          {yes}
        </Button>
      </div>
    </div>
  );
}
