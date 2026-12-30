import { useId } from 'react';
import { FOCUS_RING } from '../../components/focus-ring.ts';
import type { LocalItem } from '../../data/local-item.ts';
import type { LocalStore } from '../../data/local-store.ts';
import { CATEGORY_LABELS } from './categories.ts';
import { QUIET_BUTTON } from './controls.ts';
import { TIMES } from './describe.ts';
import { useLayoutStyles } from './layout.ts';
import { asTheyAre, groupNeeded, listBought } from './list-view.ts';
import { findStore } from './trip-view.ts';

const BOUGHT = 'Bought';
// Between a row's store and its notes.
const DOT = ' · ';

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

export interface ItemListProps extends RowControls {
  readonly items: readonly LocalItem[];
  /** The same items as their rows are placed (use-steady-rows.ts). */
  readonly placed: readonly LocalItem[];
  /** The stores that an item can be for. */
  readonly stores: readonly LocalStore[];
}

/**
 * The list: a section for each category with needed items, in the categories'
 * order, then the checked-off items under Bought, the latest first, one under
 * another. The sections are made from the items as they're placed, and each row
 * shows its item as it is now, with an Edit beside it.
 */
export function ItemList({
  items,
  placed,
  stores,
  ...controls
}: ItemListProps) {
  if (items.length === 0) return <p>The list is empty.</p>;
  const groups = groupNeeded(placed);
  const bought = listBought(placed);
  return (
    <div className="flex flex-col gap-6">
      {groups.length === 0 && <p>Nothing left to buy.</p>}
      {groups.map(({ category, items: needed }) => (
        <ItemSection
          key={category}
          title={CATEGORY_LABELS[category]}
          items={asTheyAre(needed, items)}
          stores={stores}
          controls={controls}
        />
      ))}
      {bought.length > 0 && (
        <ItemSection
          title={BOUGHT}
          items={asTheyAre(bought, items)}
          stores={stores}
          controls={controls}
        />
      )}
    </div>
  );
}

interface ItemSectionProps {
  readonly title: string;
  readonly items: readonly LocalItem[];
  /** The stores that a row names when its item is for one: none on a trip. */
  readonly stores: readonly LocalStore[];
  readonly controls: RowControls;
}

/** Rows under a heading: a category's, or those of what was bought. */
export function ItemSection({
  title,
  items,
  stores,
  controls,
}: ItemSectionProps) {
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
            <ItemRow
              item={item}
              storeName={findStore(stores, item.storeId)?.name}
              onToggle={onToggle}
            />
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
  /** The name of the store that the item is for, or undefined for any. */
  readonly storeName: string | undefined;
  readonly onToggle: (item: LocalItem) => void;
}

/**
 * A label that fills the row up to its Edit, around the item's checkbox, so
 * that a tap anywhere on it toggles the item: the name, struck through once
 * bought, the quantity when it's above 1, and on a line of their own the
 * item's store and its notes.
 */
function ItemRow({ item, storeName = '', onToggle }: ItemRowProps) {
  const styles = useLayoutStyles();
  const isBought = item.status === 'purchased';
  const details = [storeName, item.notes].filter((part) => part !== '');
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
        {details.length > 0 && (
          // The space keeps them apart from the name in the checkbox's name;
          // on screen they start a line of their own.
          <>
            {' '}
            <span className="block text-text-muted">{details.join(DOT)}</span>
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
