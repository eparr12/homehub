import { useId } from 'react';
import { FOCUS_RING } from '../../components/focus-ring.ts';
import type { LocalItem } from '../../data/local-item.ts';
import { CATEGORY_LABELS } from './categories.ts';
import { useLayoutStyles } from './layout.ts';
import { groupNeeded, listBought } from './list-view.ts';

// U+00D7, between an item's name and a quantity above 1.
const TIMES = '×';
const BOUGHT = 'Bought';

interface ItemListProps {
  readonly items: readonly LocalItem[];
  /** Called with the item whose row was tapped. */
  readonly onToggle: (item: LocalItem) => void;
}

/**
 * The list: a section for each category with needed items, in the categories'
 * order, then the checked-off items under Bought, the latest first.
 */
export function ItemList({ items, onToggle }: ItemListProps) {
  if (items.length === 0) return <p>The list is empty.</p>;
  const groups = groupNeeded(items);
  const bought = listBought(items);
  return (
    <div className="flex flex-col gap-6">
      {groups.length === 0 && <p>Nothing left to buy.</p>}
      {groups.map(({ category, items: needed }) => (
        <ItemSection
          key={category}
          title={CATEGORY_LABELS[category]}
          items={needed}
          onToggle={onToggle}
        />
      ))}
      {bought.length > 0 && (
        <ItemSection title={BOUGHT} items={bought} onToggle={onToggle} />
      )}
    </div>
  );
}

interface ItemSectionProps {
  readonly title: string;
  readonly items: readonly LocalItem[];
  readonly onToggle: (item: LocalItem) => void;
}

function ItemSection({ title, items, onToggle }: ItemSectionProps) {
  const headingId = useId();
  const styles = useLayoutStyles();
  const { sectionHeading: Heading } = styles;
  return (
    <section aria-labelledby={headingId}>
      <Heading id={headingId} className={styles.heading}>
        {title}
      </Heading>
      <ul>
        {items.map((item) => (
          <li key={item.id} className="border-b border-border last:border-b-0">
            <ItemRow item={item} onToggle={onToggle} />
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
 * A label that fills the row around the item's checkbox, so that a tap
 * anywhere on the row toggles it: the name, struck through once bought, the
 * quantity when it's above 1, and the notes on a line of their own.
 */
function ItemRow({ item, onToggle }: ItemRowProps) {
  const styles = useLayoutStyles();
  const isBought = item.status === 'purchased';
  return (
    <label className={`flex items-center ${styles.row} ${styles.target}`}>
      <input
        type="checkbox"
        checked={isBought}
        onChange={() => {
          onToggle(item);
        }}
        className={`shrink-0 accent-accent ${styles.checkbox} ${FOCUS_RING} focus-visible:outline-offset-2`}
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
