import { useId } from 'react';
import { FOCUS_RING } from '../../components/focus-ring.ts';
import type { LocalItem } from '../../data/local-item.ts';
import { CATEGORY_LABELS } from './categories.ts';
import { QUIET_BUTTON } from './controls.ts';
import { useLayoutStyles } from './layout.ts';
import { groupNeeded, listBought } from './list-view.ts';

// U+00D7, between an item's name and a quantity above 1.
const TIMES = '×';
const BOUGHT = 'Bought';

/** The row whose Edit takes focus, by its item's ID, and the ref callback that focuses it. */
export interface FocusedEdit {
  readonly itemId: string;
  readonly ref: (element: HTMLElement | null) => void;
}

/** What a row does with a tap, and which row's Edit takes focus. */
interface RowControls {
  /** Called with the item whose row was tapped. */
  readonly onToggle: (item: LocalItem) => void;
  /** Called with the item whose Edit was tapped. */
  readonly onEdit: (item: LocalItem) => void;
  /** The row whose Edit takes focus as it mounts, if any. */
  readonly focusedEdit?: FocusedEdit | undefined;
}

interface ItemListProps extends RowControls {
  readonly items: readonly LocalItem[];
}

/**
 * The list: a section for each category with needed items, in the categories'
 * order, then the checked-off items under Bought, the latest first, one under
 * another on the phone and in three columns on the wall. Each row has an Edit
 * beside it.
 */
export function ItemList({ items, ...controls }: ItemListProps) {
  const styles = useLayoutStyles();
  if (items.length === 0) return <p>The list is empty.</p>;
  const groups = groupNeeded(items);
  const bought = listBought(items);
  return (
    <div className={styles.sections}>
      {groups.length === 0 && <p>Nothing left to buy.</p>}
      {groups.map(({ category, items: needed }) => (
        <ItemSection
          key={category}
          title={CATEGORY_LABELS[category]}
          items={needed}
          controls={controls}
        />
      ))}
      {bought.length > 0 && (
        <ItemSection title={BOUGHT} items={bought} controls={controls} />
      )}
    </div>
  );
}

interface ItemSectionProps {
  readonly title: string;
  readonly items: readonly LocalItem[];
  readonly controls: RowControls;
}

function ItemSection({ title, items, controls }: ItemSectionProps) {
  const headingId = useId();
  const styles = useLayoutStyles();
  const { sectionHeading: Heading } = styles;
  const { onToggle, onEdit, focusedEdit } = controls;
  return (
    <section aria-labelledby={headingId}>
      <Heading id={headingId} className={styles.heading}>
        {title}
      </Heading>
      <ul>
        {items.map((item) => (
          <li
            key={item.id}
            className="flex items-center gap-2 border-b border-border last:border-b-0"
          >
            <ItemRow item={item} onToggle={onToggle} />
            <EditButton
              item={item}
              onEdit={onEdit}
              focusRef={
                focusedEdit?.itemId === item.id ? focusedEdit.ref : undefined
              }
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

interface ItemRowProps {
  readonly item: LocalItem;
  readonly onToggle: (item: LocalItem) => void;
}

/**
 * A label that fills the row up to its Edit, around the item's checkbox, so
 * that a tap anywhere on it toggles the item: the name, struck through once
 * bought, the quantity when it's above 1, and the notes on a line of their
 * own.
 */
function ItemRow({ item, onToggle }: ItemRowProps) {
  const styles = useLayoutStyles();
  const isBought = item.status === 'purchased';
  return (
    <label
      className={`flex min-w-0 flex-1 items-center ${styles.row} ${styles.target}`}
    >
      <input
        type="checkbox"
        checked={isBought}
        onChange={() => {
          onToggle(item);
        }}
        // Light in a dark theme too, where the browser would draw an empty box
        // dark gray: it looks switched off, and on St. Patrick's green it's too
        // faint for WEB-6 (CLAUDE.md).
        className={`shrink-0 accent-accent scheme-light ${styles.checkbox} ${FOCUS_RING} focus-visible:outline-offset-2`}
      />
      <span className="min-w-0 wrap-break-word">
        {isBought ? <s>{item.name}</s> : item.name}
        {item.quantity > 1 && ` ${TIMES} ${String(item.quantity)}`}
        {item.notes !== '' && (
          // The space keeps the notes apart from the name in the checkbox's
          // name; on screen they start a line of their own.
          <>
            {' '}
            <span className="block text-text-muted">{item.notes}</span>
          </>
        )}
      </span>
    </label>
  );
}

interface EditButtonProps {
  readonly item: LocalItem;
  readonly onEdit: (item: LocalItem) => void;
  /** The ref that focuses it, for the row whose edit sheet just closed. */
  readonly focusRef: FocusedEdit['ref'] | undefined;
}

/** Opens the item's edit sheet. It shows Edit, and a screen reader says Edit and the item's name. */
function EditButton({ item, onEdit, focusRef }: EditButtonProps) {
  const styles = useLayoutStyles();
  return (
    <button
      type="button"
      ref={focusRef}
      aria-label={`Edit ${item.name}`}
      onClick={() => {
        onEdit(item);
      }}
      className={`${QUIET_BUTTON} shrink-0 px-4 ${styles.target}`}
    >
      Edit
    </button>
  );
}
