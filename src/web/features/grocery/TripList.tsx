import type { ReactNode } from 'react';
import type { LocalStore } from '../../data/local-store.ts';
import { CATEGORY_LABELS } from './categories.ts';
import { QUIET_BUTTON } from './controls.ts';
import { describeElsewhere } from './describe.ts';
import { type ItemListProps, ItemSection } from './ItemList.tsx';
import { useLayoutStyles } from './layout.ts';
import { asTheyAre } from './list-view.ts';
import { SheetHeading } from './SheetHeading.tsx';
import { viewTrip } from './trip-view.ts';

// A trip's rows name no store: its heading does.
const NO_STORES: readonly LocalStore[] = [];

/** The trip that this phone is on. */
export interface TripOn {
  readonly store: LocalStore;
  /** When it began, as an ISO 8601 instant in UTC. */
  readonly startedAt: string;
}

interface TripListProps extends ItemListProps {
  readonly trip: TripOn;
  /** Whether the heading takes the focus as the list shows, as it does once the trip has started. */
  readonly takesFocus: boolean;
  /** Called as Done shopping is tapped. */
  readonly onDone: () => void;
  /** Add an item. */
  readonly children: ReactNode;
}

/**
 * The list while this phone is on a trip: what's left to get there, by aisle in
 * the store's order, then what has gone into the cart since the trip began, and
 * how much is for other stores, so that nothing is hidden without a word.
 */
export function TripList({
  items,
  placed,
  stores,
  trip,
  takesFocus,
  onDone,
  children,
  ...controls
}: TripListProps) {
  const { target } = useLayoutStyles();
  const { store, startedAt } = trip;
  const { aisles, cart, elsewhere } = viewTrip(
    placed,
    store,
    stores,
    startedAt,
  );
  return (
    <div className="flex animate-settle flex-col gap-6">
      <SheetHeading takesFocus={takesFocus}>
        Shopping at {store.name}
      </SheetHeading>
      <div className="grid grid-cols-2 gap-4">
        <button
          type="button"
          onClick={onDone}
          className={`${QUIET_BUTTON} px-4 ${target}`}
        >
          Done shopping
        </button>
        {children}
      </div>
      {aisles.length === 0 && <p>Nothing left to get here.</p>}
      {aisles.map(({ category, items: needed }) => (
        <ItemSection
          key={category}
          title={CATEGORY_LABELS[category]}
          items={asTheyAre(needed, items)}
          stores={NO_STORES}
          controls={controls}
        />
      ))}
      {cart.length > 0 && (
        <ItemSection
          title="In the cart"
          items={asTheyAre(cart, items)}
          stores={NO_STORES}
          controls={controls}
        />
      )}
      {elsewhere > 0 && <p>{describeElsewhere(elsewhere)}</p>}
    </div>
  );
}
