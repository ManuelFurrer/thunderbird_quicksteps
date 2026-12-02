import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  MAX_SEARCH_BAR_MIN_STEPS,
  normalizeSearchBarMinSteps
} from '../../src/utils/quickstep-settings.js';

describe('normalizeSearchBarMinSteps', () => {
  it.each([
    [0, 0],
    ['0', 0],
    ['12', 12],
    [999, 999],
    [1000, 999],
    ['10000', 999],
    [4.9, 4],
    [' 8 ', 8],
    [-1, 5],
    ['-20', 5],
    [NaN, 5],
    [Infinity, 5],
    [undefined, 5],
    [null, 5],
    ['', 5],
    ['invalid', 5]
  ])('normalizes %j to %i', (input, expected) => {
    expect(normalizeSearchBarMinSteps(input)).toBe(expected);
  });

  it('keeps the public defaults immutable and within the allowed range', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      autoClosePopup: false,
      showSearchBar: true,
      searchBarMinSteps: 5
    });
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
    expect(MAX_SEARCH_BAR_MIN_STEPS).toBe(999);
  });
});
