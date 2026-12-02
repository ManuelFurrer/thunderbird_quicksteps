import { afterEach, describe, expect, it, vi } from 'vitest';
import { countStepsInTree, debounce, generateId } from '../../src/utils/general-utils.js';

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('generateId', () => {
  it('creates unique ids with the quick-step prefix and a UUID', () => {
    const ids = Array.from({ length: 10 }, generateId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^qs_[0-9a-f-]{36}$/);
  });
});

describe('countStepsInTree', () => {
  it('counts nested and legacy steps while ignoring folders and invalid entries', () => {
    expect(
      countStepsInTree([
        { id: 'legacy' },
        {
          type: 'folder',
          children: [
            { type: 'step', enabled: false },
            { type: 'folder', children: [{ type: 'step' }] },
            { type: 'folder' }
          ]
        },
        null,
        false,
        'invalid'
      ])
    ).toBe(3);
  });

  it.each([undefined, null, []])('counts an empty tree as zero: %j', (items) => {
    expect(countStepsInTree(items)).toBe(0);
  });
});

describe('debounce', () => {
  it('runs only the latest call after a full quiet interval, with its arguments', () => {
    vi.useFakeTimers();
    const callback = vi.fn();
    const debounced = debounce(callback, 150);
    debounced('first');
    vi.advanceTimersByTime(100);
    debounced('last', 2);
    vi.advanceTimersByTime(149);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledExactlyOnceWith('last', 2);
    debounced('next');
    vi.advanceTimersByTime(150);
    expect(callback).toHaveBeenLastCalledWith('next');
    expect(callback).toHaveBeenCalledTimes(2);
  });

  it('keeps independent debounced callbacks separate', () => {
    vi.useFakeTimers();
    const first = vi.fn();
    const second = vi.fn();
    debounce(first, 10)('a');
    debounce(second, 20)('b');
    vi.advanceTimersByTime(10);
    expect(first).toHaveBeenCalledExactlyOnceWith('a');
    expect(second).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10);
    expect(second).toHaveBeenCalledExactlyOnceWith('b');
  });
});
