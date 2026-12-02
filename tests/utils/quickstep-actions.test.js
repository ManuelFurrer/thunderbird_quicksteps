import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_TYPES, getActionLabel } from '../../src/utils/quickstep-actions.js';
import { createMessengerMock } from '../helpers/messenger-mock.js';

beforeEach(() => vi.stubGlobal('messenger', createMessengerMock()));
afterEach(() => vi.unstubAllGlobals());

describe('action labels', () => {
  it.each([
    ['mark_read', 'actionMarkRead'],
    ['mark_unread', 'actionMarkUnread'],
    ['flag', 'actionFlag'],
    ['unflag', 'actionUnflag'],
    ['mark_junk', 'actionMarkJunk'],
    ['mark_not_junk', 'actionMarkNotJunk'],
    ['archive', 'actionArchive'],
    ['delete', 'actionDeleteTrash'],
    ['delete_permanent', 'actionDeletePermanent']
  ])('localizes %s', (type, expected) => {
    expect(getActionLabel({ type })).toBe(expected);
  });

  it.each([
    ['move', 'actionMoveLabel'],
    ['copy', 'actionCopyLabel']
  ])('includes the destination for %s', (type, key) => {
    expect(getActionLabel({ type, folder: { name: 'Inbox' } })).toBe(`${key}:Inbox`);
    expect(getActionLabel({ type })).toBe(`${key}:?`);
  });

  it('falls back to an unknown action name', () => {
    expect(getActionLabel({ type: 'future_action' })).toBe('future_action');
  });

  it('requires destinations only for move and copy and has a label for every offered action', () => {
    expect(
      ACTION_TYPES.filter((action) => action.needsFolder).map((action) => action.value)
    ).toEqual(['move', 'copy']);
    for (const { value } of ACTION_TYPES) expect(getActionLabel({ type: value })).not.toBe(value);
  });
});
