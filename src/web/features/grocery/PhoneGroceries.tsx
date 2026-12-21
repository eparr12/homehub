import { GroceryView } from './GroceryView.tsx';

/** The phone's first view: the grocery list under its title. */
export function PhoneGroceries() {
  return (
    <>
      <h1 className="mb-2 text-3xl font-semibold">Groceries</h1>
      <GroceryView layout="phone" />
    </>
  );
}
