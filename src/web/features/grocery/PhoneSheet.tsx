import { useId, useState } from 'react';
import { useIsOffline } from '../../data/connectivity.ts';
import type { LocalStore } from '../../data/local-store.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { useTellOfTrip } from '../../data/use-tell-of-trip.ts';
import { AddItemForm } from './AddItemForm.tsx';
import { BUTTON, QUIET_BUTTON } from './controls.ts';
import { describeWallNotice } from './describe.ts';
import { useLayoutStyles } from './layout.ts';
import { SheetHeading } from './SheetHeading.tsx';
import { StoreSheet } from './StoreSheet.tsx';
import { findStore } from './trip-view.ts';
import type { ActionRunner } from './use-action-runner.ts';

/**
 * What only the phone shows in the list's place: the add form, Go shopping, or
 * a store's sheet. An item's edit sheet isn't one of them, because the wall has
 * that too.
 */
export type PhoneView =
  | { readonly view: 'add-sheet' }
  | { readonly view: 'go-shopping' }
  | {
      readonly view: 'store-sheet';
      /** The store that it edits, or undefined to add one. */
      readonly storeId: string | undefined;
    };

/** What each of them can need. */
interface SheetProps {
  readonly stores: readonly LocalStore[];
  /** The grocery view's runner, so that why a change didn't go through shows in its alert. */
  readonly run: ActionRunner['run'];
  /** Shows the list again. */
  readonly onBack: () => void;
}

interface PhoneSheetProps extends SheetProps {
  readonly shown: PhoneView;
  /** Shows another of them in this one's place. */
  readonly onShow: (next: PhoneView) => void;
}

/** The phone's add form, Go shopping or a store's sheet, whichever shows in the list's place. */
export function PhoneSheet({
  shown,
  stores,
  run,
  onShow,
  onBack,
}: PhoneSheetProps) {
  if (shown.view === 'add-sheet') {
    return <AddSheet stores={stores} run={run} onBack={onBack} />;
  }
  if (shown.view === 'go-shopping') {
    return (
      <GoShopping
        stores={stores}
        run={run}
        onEdit={(storeId) => {
          onShow({ view: 'store-sheet', storeId });
        }}
        onBack={onBack}
      />
    );
  }
  return (
    <StoreSheet
      store={findStore(stores, shown.storeId)}
      run={run}
      onDone={() => {
        onShow({ view: 'go-shopping' });
      }}
    />
  );
}

/**
 * The phone's add form, in the list's place, with Back to the list under it.
 * Its name is held here, so that it's empty each time the sheet opens.
 */
function AddSheet({ stores, run, onBack }: SheetProps) {
  const [name, setName] = useState('');
  return (
    <div className="flex animate-settle flex-col gap-6">
      <AddItemForm
        stores={stores}
        run={run}
        name={name}
        onNameChange={setName}
      />
      <BackToTheList onBack={onBack} />
    </div>
  );
}

interface GoShoppingProps extends SheetProps {
  /** Opens the sheet of the store with that ID, or an empty one for a new store. */
  readonly onEdit: (storeId: string | undefined) => void;
}

/**
 * Where a trip starts, and where the stores are made: each store has a button
 * that starts shopping there, with its Edit beside it. A tap on Start starts
 * the trip, and once that has gone through, it tells the server, for the wall.
 * The view follows as soon as the trip has been read, as it does after a trip
 * that another tab started, and waits for no answer.
 */
function GoShopping({ stores, run, onEdit, onBack }: GoShoppingProps) {
  const actions = useGroceryActions();
  const tellOfTrip = useTellOfTrip();
  const { target } = useLayoutStyles();
  const headingId = useId();
  const start = async (storeId: string): Promise<void> => {
    if (await run(() => actions.startTrip(storeId))) await run(tellOfTrip);
  };
  return (
    <section
      aria-labelledby={headingId}
      className="flex animate-settle flex-col gap-6"
    >
      <SheetHeading id={headingId}>Go shopping</SheetHeading>
      {stores.length === 0 ? (
        <p>No stores yet. Add the one you shop at, and its aisles.</p>
      ) : (
        <>
          <WallNotice />
          <ul className="flex flex-col gap-4">
            {stores.map(({ id, name }) => (
              <li key={id} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    // Voided because run() never rejects: what went wrong
                    // shows in the view's alert.
                    void start(id);
                  }}
                  className={`${BUTTON} min-w-0 flex-1 py-2 wrap-break-word ${target}`}
                >
                  Start shopping at {name}
                </button>
                <button
                  type="button"
                  aria-label={`Edit ${name}`}
                  onClick={() => {
                    onEdit(id);
                  }}
                  className={`${QUIET_BUTTON} shrink-0 px-4 ${target}`}
                >
                  Edit
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button
        type="button"
        onClick={() => {
          onEdit(undefined);
        }}
        className={`${QUIET_BUTTON} self-start px-4 ${target}`}
      >
        Add a store
      </button>
      <BackToTheList onBack={onBack} />
    </section>
  );
}

/**
 * Whether the wall will say that this phone is shopping. It's always two lines
 * tall, so that no button moves under a finger as the signal comes and goes.
 */
function WallNotice() {
  const isOffline = useIsOffline();
  return (
    <p className="min-h-[2lh] text-text-muted">
      {describeWallNotice(isOffline)}
    </p>
  );
}

function BackToTheList({ onBack }: { readonly onBack: () => void }) {
  const { target } = useLayoutStyles();
  return (
    <button
      type="button"
      onClick={onBack}
      className={`${QUIET_BUTTON} self-start px-4 ${target}`}
    >
      Back to the list
    </button>
  );
}
