import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useGroceryLayout, useLayoutStyles } from './layout.ts';

describe('a layout hook outside a GroceryLayoutContext', () => {
  it.each<{ readonly name: string; readonly useHook: () => unknown }>([
    { name: 'useGroceryLayout', useHook: useGroceryLayout },
    { name: 'useLayoutStyles', useHook: useLayoutStyles },
  ])('$name throws an error that names the context', ({ useHook }) => {
    expect(() => renderHook(useHook)).toThrow(
      'useGroceryLayout needs a GroceryLayoutContext above it',
    );
  });
});
