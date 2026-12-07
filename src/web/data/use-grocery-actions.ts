import { useAppData } from './app-data.ts';
import type { GroceryActions } from './grocery-actions.ts';

/** The actions, a screen's only way to change the list (WEB-4). */
export function useGroceryActions(): GroceryActions {
  return useAppData().actions;
}
