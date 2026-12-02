import { describe, expect, it } from 'vitest';
import { searchTree, shouldShowSearchBar } from '../../src/utils/search-utils.js';

const tree = [
  {
    id: 'work',
    type: 'folder',
    name: 'Work',
    children: [
      { id: 'archive', name: 'Archive mail' },
      { id: 'nested', type: 'folder', name: 'Later', children: [{ id: 'read', name: 'Read mail' }] }
    ]
  },
  { id: 'personal', name: 'Personal archive' }
];

describe('searchTree', () => {
  it('matches names without case or surrounding whitespace and preserves ancestor folders', () => {
    expect(searchTree(tree, '  READ  ')).toEqual([
      {
        ...tree[0],
        children: [{ ...tree[0].children[1], children: [{ id: 'read', name: 'Read mail' }] }]
      }
    ]);
  });

  it('includes all children when their folder name matches', () => {
    expect(searchTree(tree, 'work')).toEqual([tree[0]]);
  });

  it('returns matches in tree order without modifying the original tree', () => {
    const original = structuredClone(tree);
    const result = searchTree(tree, 'archive');
    expect(result).toEqual([{ ...tree[0], children: [tree[0].children[0]] }, tree[1]]);
    expect(tree).toEqual(original);
    expect(result[0]).not.toBe(tree[0]);
  });

  it('returns the original tree for blank searches and no matches for an absent name', () => {
    expect(searchTree(tree, ' \t ')).toBe(tree);
    expect(searchTree(tree, 'missing')).toEqual([]);
  });

  it.each([
    [null, 'a'],
    [{}, 'a'],
    [tree, null],
    [tree, 12]
  ])('rejects invalid input %j / %j', (items, query) => {
    expect(searchTree(items, query)).toEqual([]);
  });

  it('ignores invalid nodes and folders with no children', () => {
    expect(searchTree([null, 1, {}, { type: 'folder', name: 'Empty' }], 'missing')).toEqual([]);
  });
});

describe('shouldShowSearchBar', () => {
  it('uses a strict threshold and counts steps at every depth', () => {
    expect(shouldShowSearchBar({ showSearchBar: true, searchBarMinSteps: 3 }, tree)).toBe(false);
    expect(shouldShowSearchBar({ showSearchBar: true, searchBarMinSteps: 2 }, tree)).toBe(true);
    expect(shouldShowSearchBar({ showSearchBar: true, searchBarMinSteps: 0 }, [])).toBe(false);
  });

  it('respects the disabled setting and normalizes invalid thresholds', () => {
    expect(shouldShowSearchBar(undefined, tree)).toBe(false);
    expect(shouldShowSearchBar({ showSearchBar: false, searchBarMinSteps: 0 }, tree)).toBe(false);
    expect(shouldShowSearchBar({ showSearchBar: true, searchBarMinSteps: -1 }, tree)).toBe(false);
  });
});
