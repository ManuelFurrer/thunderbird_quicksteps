import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMessengerMock } from './helpers/messenger-mock.js';

async function loadBackground(messengerOverrides = {}) {
  vi.resetModules();
  const messenger = createMessengerMock(messengerOverrides);
  vi.stubGlobal('messenger', messenger);
  await import('../src/background.js');
  const listener = messenger.runtime.onMessage.addListener.mock.calls[0][0];
  return { messenger, listener };
}

describe('background', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('GET_QUICK_STEPS', () => {
    const makeSteps = () => [
      { id: '1', name: 'Global', enabled: true, actions: [{ type: 'flag' }], accountIds: null },
      {
        id: '2',
        name: 'Work only',
        enabled: true,
        actions: [{ type: 'flag' }],
        accountIds: ['acct1']
      },
      {
        id: '3',
        name: 'Personal only',
        enabled: true,
        actions: [{ type: 'flag' }],
        accountIds: ['acct2']
      },
      {
        id: '4',
        name: 'Personal only',
        enabled: false,
        actions: [{ type: 'flag' }],
        accountIds: ['acct3']
      },
      { id: '5', name: 'Legacy', enabled: true, actions: [{ type: 'flag' }] }
    ];

    it('seeds and persists three default steps on first access', async () => {
      const { messenger, listener } = await loadBackground();

      const steps = await listener({ type: 'GET_QUICK_STEPS' });

      expect(steps).toHaveLength(3);
      expect(steps[0]).toMatchObject({
        name: 'defaultStep1Name',
        color: '#4CAF50',
        requireConfirmation: false,
        enabled: true,
        actions: [{ type: 'mark_read' }, { type: 'archive' }]
      });
      expect(steps[1].actions).toEqual([{ type: 'delete' }]);
      expect(steps[2].actions).toEqual([{ type: 'flag' }, { type: 'mark_unread' }]);

      const ids = steps.map((s) => s.id);
      expect(new Set(ids).size).toBe(3);
      expect(ids.every((id) => id.startsWith('qs_'))).toBe(true);

      expect(messenger.storage.local.set).toHaveBeenCalledWith({
        quicksteps: steps,
        schemaVersion: 1
      });
    });

    it('returns previously persisted steps instead of regenerating defaults', async () => {
      const existing = [
        {
          id: 'qs_1',
          type: 'step',
          name: 'Custom',
          color: '#000',
          enabled: true,
          actions: [{ type: 'flag' }]
        }
      ];
      const { messenger, listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: existing, schemaVersion: 1 })) } }
      });

      const steps = await listener({ type: 'GET_QUICK_STEPS' });

      expect(steps).toEqual(existing);
      expect(messenger.storage.local.set).not.toHaveBeenCalled();
    });

    it('filters to only enabled steps when onlyEnabled is true', async () => {
      const existing = [
        { id: '1', name: 'A', enabled: true, actions: [{ type: 'flag' }] },
        { id: '2', name: 'B', enabled: false, actions: [{ type: 'flag' }] },
        { id: '3', name: 'C', actions: [{ type: 'flag' }] }
      ];
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: existing })) } }
      });

      const steps = await listener({ type: 'GET_QUICK_STEPS', onlyEnabled: true });

      expect(steps.map((s) => s.id)).toEqual(['1', '3']);
    });

    it('returns all steps when no accountId is provided', async () => {
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: makeSteps() })) } }
      });

      const result = await listener({ type: 'GET_QUICK_STEPS' });

      expect(result.map((s) => s.id)).toEqual(['1', '2', '3', '4', '5']);
    });

    it('returns the correct steps when an accountId is provided', async () => {
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: makeSteps() })) } }
      });

      const result = await listener({ type: 'GET_QUICK_STEPS', accountId: 'acct2' });

      expect(result.map((s) => s.id)).toEqual(['1', '3', '5']);
    });

    it('applies both onlyEnabled and accountId filters together', async () => {
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: makeSteps() })) } }
      });

      const result = await listener({
        type: 'GET_QUICK_STEPS',
        onlyEnabled: true,
        accountId: 'acct2'
      });

      expect(result.map((s) => s.id)).toEqual(['1', '3', '5']);
    });

    it("doesn't return the provided accountId, when the account isn't enabled and onlyEnabled is true", async () => {
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: makeSteps() })) } }
      });

      const result = await listener({
        type: 'GET_QUICK_STEPS',
        onlyEnabled: true,
        accountId: 'acct3'
      });

      expect(result.map((s) => s.id)).toEqual(['1', '5']);
    });
  });

  describe('SAVE_QUICK_STEPS', () => {
    it('persists the given steps array and reports success', async () => {
      const { messenger, listener } = await loadBackground();
      const steps = [{ id: 'a', name: 'A', actions: [] }];

      const result = await listener({ type: 'SAVE_QUICK_STEPS', steps });

      expect(result).toEqual({ success: true });
      expect(messenger.storage.local.set).toHaveBeenCalledWith({
        quicksteps: steps,
        schemaVersion: 1
      });

      const updatedSteps = await listener({ type: 'GET_QUICK_STEPS' });
      expect(updatedSteps).toStrictEqual(steps);
    });
  });

  describe('GET_SETTINGS / SAVE_SETTINGS', () => {
    it('returns default settings when nothing is stored', async () => {
      const { listener } = await loadBackground();

      const settings = await listener({ type: 'GET_SETTINGS' });

      expect(settings).toEqual({
        autoClosePopup: false,
        showSearchBar: true,
        searchBarMinSteps: 5
      });
    });

    it('merges stored settings over the defaults', async () => {
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ settings: { autoClosePopup: true } })) } }
      });

      const settings = await listener({ type: 'GET_SETTINGS' });

      expect(settings).toEqual({ autoClosePopup: true, showSearchBar: true, searchBarMinSteps: 5 });
    });

    it('persists settings via SAVE_SETTINGS', async () => {
      const { messenger, listener } = await loadBackground();

      const result = await listener({ type: 'SAVE_SETTINGS', settings: { autoClosePopup: true } });

      expect(result).toEqual({ success: true });
      expect(messenger.storage.local.set).toHaveBeenCalledWith({
        settings: { autoClosePopup: true }
      });
    });
  });

  describe('GET_ALL_FOLDERS', () => {
    it('flattens nested subfolders across accounts and excludes [Gmail]', async () => {
      const accounts = [
        {
          id: 'acct1',
          name: 'Work',
          rootFolder: {
            subFolders: [
              {
                id: 'f1',
                name: 'Inbox',
                path: '/Inbox',
                subFolders: [{ id: 'f1a', name: 'Archive', path: '/Inbox/Archive' }]
              },
              { id: 'f2', name: '[Gmail]', path: 'Gmail', subFolders: [] }
            ]
          }
        },
        {
          id: 'acct2',
          name: 'Personal',
          rootFolder: { subFolders: [{ id: 'f3', name: 'Inbox', path: '/Inbox' }] }
        }
      ];
      const { listener } = await loadBackground({
        accounts: { list: vi.fn(() => accounts) }
      });

      const folders = await listener({ type: 'GET_ALL_FOLDERS' });

      expect(folders).toEqual([
        { accountId: 'acct1', accountName: 'Work', path: '/Inbox', name: 'Inbox', id: 'f1' },
        {
          accountId: 'acct1',
          accountName: 'Work',
          path: '/Inbox/Archive',
          name: 'Archive',
          id: 'f1a'
        },
        { accountId: 'acct2', accountName: 'Personal', path: '/Inbox', name: 'Inbox', id: 'f3' }
      ]);
    });

    it('returns an empty array if messenger.accounts.list throws', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { listener } = await loadBackground({
        accounts: {
          list: vi.fn(() => {
            throw new Error('boom');
          })
        }
      });

      const folders = await listener({ type: 'GET_ALL_FOLDERS' });

      expect(folders).toEqual([]);

      errorSpy.mockRestore();
    });

    it('handles accounts without any subfolders', async () => {
      const { listener } = await loadBackground({
        accounts: { list: vi.fn(() => [{ id: 'a', name: 'Empty', rootFolder: {} }]) }
      });

      const folders = await listener({ type: 'GET_ALL_FOLDERS' });

      expect(folders).toEqual([]);
    });
  });

  describe('GET_ACCOUNTS', () => {
    it('returns accounts', async () => {
      const accounts = [
        { id: 'a1', name: 'Work Gmail', rootFolder: { subFolders: [] } },
        { id: 'a2', name: 'Personal Outlook', rootFolder: { subFolders: [] } }
      ];
      const { listener } = await loadBackground({
        accounts: { list: vi.fn(() => accounts) }
      });

      const result = await listener({ type: 'GET_ACCOUNTS' });

      expect(result).toEqual([
        { id: 'a1', name: 'Work Gmail' },
        { id: 'a2', name: 'Personal Outlook' }
      ]);
    });

    it('returns an empty array when accounts.list throws', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { listener } = await loadBackground({
        accounts: {
          list: vi.fn(() => {
            throw new Error('permission denied');
          })
        }
      });

      const result = await listener({ type: 'GET_ACCOUNTS' });

      expect(result).toEqual([]);

      errorSpy.mockRestore();
    });
  });

  describe('EXECUTE_QUICK_STEP', () => {
    const baseStep = (overrides = {}) => ({
      id: 'step1',
      name: 'My Step',
      enabled: true,
      actions: [{ type: 'mark_read' }],
      ...overrides
    });

    it("fails with errorQuickStepNotFound when the id doesn't match any step", async () => {
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [] })) } }
      });

      const result = await listener({
        type: 'EXECUTE_QUICK_STEP',
        quickStepId: 'missing',
        tabId: 1
      });

      expect(result).toEqual({ success: false, errors: ['errorQuickStepNotFound'] });
    });

    it('fails with errorNoActionsAssigned when the step has no actions', async () => {
      const step = baseStep({ actions: [] });
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [step] })) } }
      });

      const result = await listener({
        type: 'EXECUTE_QUICK_STEP',
        quickStepId: 'step1',
        tabId: 1
      });

      expect(result).toEqual({ success: false, errors: ['errorNoActionsAssigned'] });
    });

    it('fails with errorNoMessageSelected when nothing is displayed', async () => {
      const step = baseStep();
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [step] })) } },
        messageDisplay: { getDisplayedMessages: vi.fn(() => Promise.resolve({ messages: [] })) }
      });

      const result = await listener({
        type: 'EXECUTE_QUICK_STEP',
        quickStepId: 'step1',
        tabId: 1
      });

      expect(result).toEqual({ success: false, errors: ['errorNoMessageSelected'] });
    });

    it('runs every action against every displayed message and reports success', async () => {
      const step = baseStep({ actions: [{ type: 'mark_read' }, { type: 'archive' }] });
      const messages = [{ id: 'm1' }, { id: 'm2' }];
      const { messenger, listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [step] })) } },
        messageDisplay: { getDisplayedMessages: vi.fn(() => Promise.resolve({ messages })) }
      });

      const result = await listener({
        type: 'EXECUTE_QUICK_STEP',
        quickStepId: 'step1',
        tabId: 1
      });

      expect(result.success).toBe(true);
      expect(result.anySucceeded).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.messageCount).toBe(2);
      expect(result.results).toEqual([
        { action: 'mark_read', success: true },
        { action: 'archive', success: true }
      ]);

      expect(messenger.messages.update).toHaveBeenCalledWith('m1', { read: true });
      expect(messenger.messages.update).toHaveBeenCalledWith('m2', { read: true });
      expect(messenger.messages.archive).toHaveBeenCalledWith(['m1', 'm2']);
    });

    it('stops at the first failing action and reports partial success', async () => {
      const step = baseStep({
        actions: [{ type: 'mark_read' }, { type: 'move' }, { type: 'archive' }]
      });
      const { messenger, listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [step] })) } },
        messageDisplay: {
          getDisplayedMessages: vi.fn(() => Promise.resolve({ messages: [{ id: 'm1' }] }))
        }
      });

      const result = await listener({
        type: 'EXECUTE_QUICK_STEP',
        quickStepId: 'step1',
        tabId: 1
      });

      expect(messenger.messages.archive).not.toHaveBeenCalled();
      expect(result.success).toBe(false);
      expect(result.anySucceeded).toBe(true);
      expect(result.results).toEqual([
        { action: 'mark_read', success: true },
        { action: 'move', success: false, error: 'errorNoFolderSpecified' }
      ]);
      expect(result.errors).toEqual(['errorNoFolderSpecified']);
    });

    it("moves and copies to the action's folder id when provided", async () => {
      const step = baseStep({
        actions: [
          { type: 'move', folder: { id: 'folder-1' } },
          { type: 'copy', folder: { id: 'folder-2' } }
        ]
      });
      const { messenger, listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [step] })) } },
        messageDisplay: {
          getDisplayedMessages: vi.fn(() => Promise.resolve({ messages: [{ id: 'm1' }] }))
        }
      });

      const result = await listener({
        type: 'EXECUTE_QUICK_STEP',
        quickStepId: 'step1',
        tabId: 1
      });

      expect(result.success).toBe(true);
      expect(messenger.messages.move).toHaveBeenCalledWith(['m1'], 'folder-1');
      expect(messenger.messages.copy).toHaveBeenCalledWith(['m1'], 'folder-2');
    });

    it('permanently deletes when action type is delete_permanent', async () => {
      const step = baseStep({ actions: [{ type: 'delete_permanent' }] });
      const { messenger, listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [step] })) } },
        messageDisplay: {
          getDisplayedMessages: vi.fn(() => Promise.resolve({ messages: [{ id: 'm1' }] }))
        }
      });

      await listener({ type: 'EXECUTE_QUICK_STEP', quickStepId: 'step1', tabId: 1 });

      expect(messenger.messages.delete).toHaveBeenCalledWith(['m1'], { deletePermanently: true });
    });

    it('flags and unflags messages', async () => {
      const step = baseStep({ actions: [{ type: 'flag' }, { type: 'unflag' }] });
      const { messenger, listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [step] })) } },
        messageDisplay: {
          getDisplayedMessages: vi.fn(() => Promise.resolve({ messages: [{ id: 'm1' }] }))
        }
      });

      await listener({ type: 'EXECUTE_QUICK_STEP', quickStepId: 'step1', tabId: 1 });

      expect(messenger.messages.update).toHaveBeenCalledWith('m1', { flagged: true });
      expect(messenger.messages.update).toHaveBeenCalledWith('m1', { flagged: false });
    });

    it('marks every message as junk and not junk', async () => {
      const step = baseStep({ actions: [{ type: 'mark_junk' }, { type: 'mark_not_junk' }] });
      const { messenger, listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [step] })) } },
        messageDisplay: {
          getDisplayedMessages: vi.fn(() =>
            Promise.resolve({ messages: [{ id: 'm1' }, { id: 'm2' }] })
          )
        }
      });

      const result = await listener({ type: 'EXECUTE_QUICK_STEP', quickStepId: 'step1', tabId: 1 });

      expect(result.success).toBe(true);
      expect(result.results).toEqual([
        { action: 'mark_junk', success: true },
        { action: 'mark_not_junk', success: true }
      ]);
      expect(messenger.messages.update).toHaveBeenCalledWith('m1', { junk: true });
      expect(messenger.messages.update).toHaveBeenCalledWith('m2', { junk: true });
      expect(messenger.messages.update).toHaveBeenCalledWith('m1', { junk: false });
      expect(messenger.messages.update).toHaveBeenCalledWith('m2', { junk: false });
    });

    it('reports an unknown action type as an error', async () => {
      const step = baseStep({ actions: [{ type: 'not_a_real_action' }] });
      const { listener } = await loadBackground({
        storage: { local: { get: vi.fn(() => ({ quicksteps: [step] })) } },
        messageDisplay: {
          getDisplayedMessages: vi.fn(() => Promise.resolve({ messages: [{ id: 'm1' }] }))
        }
      });

      const result = await listener({ type: 'EXECUTE_QUICK_STEP', quickStepId: 'step1', tabId: 1 });

      expect(result.errors).toEqual(['errorUnknownActionType']);
    });
  });

  describe('tree migration and filtering', () => {
    it('migrates legacy and nested steps once, removes invalid entries and preserves properties', async () => {
      const stored = [
        null,
        false,
        { id: 'legacy', name: 'Legacy', icon: '⭐' },
        {
          id: 'folder',
          type: 'folder',
          name: 'Folder',
          isFlattened: true,
          children: [
            null,
            { id: 'nested', actions: [{ type: 'flag' }] },
            { id: 'empty', type: 'folder' }
          ]
        }
      ];
      const { messenger, listener } = await loadBackground();
      await messenger.storage.local.set({ quicksteps: stored });
      messenger.storage.local.set.mockClear();
      const migrated = await listener({ type: 'GET_QUICK_STEPS' });
      expect(migrated).toEqual([
        { type: 'step', id: 'legacy', name: 'Legacy', icon: '⭐' },
        {
          id: 'folder',
          type: 'folder',
          name: 'Folder',
          isFlattened: true,
          children: [
            { type: 'step', id: 'nested', actions: [{ type: 'flag' }] },
            { id: 'empty', type: 'folder', children: [] }
          ]
        }
      ]);
      expect(messenger.storage.local.set).toHaveBeenCalledExactlyOnceWith({
        quicksteps: migrated,
        schemaVersion: 1
      });
      await expect(listener({ type: 'GET_QUICK_STEPS' })).resolves.toEqual(migrated);
      expect(messenger.storage.local.set).toHaveBeenCalledTimes(1);
      expect(stored[2]).not.toHaveProperty('type');
    });

    it('preserves an intentionally empty saved list without reseeding defaults', async () => {
      const { messenger, listener } = await loadBackground({
        storage: { local: { get: vi.fn().mockResolvedValue({ quicksteps: [], schemaVersion: 1 }) } }
      });
      await expect(listener({ type: 'GET_QUICK_STEPS' })).resolves.toEqual([]);
      expect(messenger.storage.local.set).not.toHaveBeenCalled();
    });

    it('filters at every depth, prunes empty enabled folders and treats empty accountIds as global', async () => {
      const visible = { id: 'visible', type: 'step', accountIds: ['a1'] };
      const global = { id: 'global', type: 'step', accountIds: [] };
      const stored = [
        {
          id: 'root',
          type: 'folder',
          children: [
            {
              id: 'nested',
              type: 'folder',
              children: [visible, { id: 'wrong-account', type: 'step', accountIds: ['a2'] }]
            },
            {
              id: 'disabled-folder',
              type: 'folder',
              children: [{ id: 'disabled', type: 'step', enabled: false }]
            },
            global
          ]
        }
      ];
      const original = structuredClone(stored);
      const { listener } = await loadBackground({
        storage: {
          local: { get: vi.fn().mockResolvedValue({ quicksteps: stored, schemaVersion: 1 }) }
        }
      });
      expect(
        await listener({ type: 'GET_QUICK_STEPS', onlyEnabled: true, accountId: 'a1' })
      ).toEqual([
        { ...stored[0], children: [{ ...stored[0].children[0], children: [visible] }, global] }
      ]);
      expect(stored).toEqual(original);
    });

    it('retains empty folders for the editor when onlyEnabled is false', async () => {
      const folder = {
        id: 'folder',
        type: 'folder',
        children: [{ id: 'step', type: 'step', accountIds: ['a2'] }]
      };
      const { listener } = await loadBackground({
        storage: {
          local: { get: vi.fn().mockResolvedValue({ quicksteps: [folder], schemaVersion: 1 }) }
        }
      });
      await expect(listener({ type: 'GET_QUICK_STEPS', accountId: 'a1' })).resolves.toEqual([
        { ...folder, children: [] }
      ]);
    });

    it('excludes the Gmail container while retaining its real subfolders', async () => {
      const { messenger, listener } = await loadBackground({
        accounts: {
          list: vi.fn().mockResolvedValue([
            {
              id: 'a1',
              name: 'Work',
              rootFolder: {
                subFolders: [
                  {
                    id: 'container',
                    name: '[Gmail]',
                    subFolders: [{ id: 'archive', name: 'All Mail', path: '/[Gmail]/All Mail' }]
                  }
                ]
              }
            }
          ])
        }
      });
      await expect(listener({ type: 'GET_ALL_FOLDERS' })).resolves.toEqual([
        {
          id: 'archive',
          name: 'All Mail',
          path: '/[Gmail]/All Mail',
          accountId: 'a1',
          accountName: 'Work'
        }
      ]);
      expect(messenger.accounts.list).toHaveBeenCalledExactlyOnceWith(true);
    });
  });

  describe('execution fallbacks and failures', () => {
    async function setupExecution(
      overrides = {},
      steps = [{ id: 's1', type: 'step', actions: [{ type: 'delete' }] }]
    ) {
      const { messenger, listener } = await loadBackground({
        ...overrides,
        storage: {
          local: { get: vi.fn().mockResolvedValue({ quicksteps: steps, schemaVersion: 1 }) }
        }
      });
      return {
        messenger,
        execute: (tabId = 42) => listener({ type: 'EXECUTE_QUICK_STEP', quickStepId: 's1', tabId })
      };
    }

    it('finds nested steps and passes all selected message ids to ordinary deletion', async () => {
      const { messenger, execute } = await setupExecution(
        {
          mailTabs: {
            getSelectedMessages: vi.fn().mockResolvedValue({ messages: [{ id: 1 }, { id: 2 }] })
          }
        },
        [
          {
            type: 'folder',
            id: 'folder',
            children: [{ id: 's1', type: 'step', actions: [{ type: 'delete' }] }]
          }
        ]
      );
      const result = await execute();
      expect(messenger.messageDisplay.getDisplayedMessages).toHaveBeenCalledExactlyOnceWith(42);
      expect(messenger.mailTabs.getSelectedMessages).toHaveBeenCalledExactlyOnceWith(42);
      expect(messenger.messages.delete).toHaveBeenCalledExactlyOnceWith([1, 2]);
      expect(result).toMatchObject({ success: true, messageCount: 2, errors: [] });
    });

    it('prefers displayed messages over selected messages', async () => {
      const { messenger, execute } = await setupExecution({
        messageDisplay: {
          getDisplayedMessages: vi.fn().mockResolvedValue({ messages: [{ id: 9 }] })
        }
      });
      await execute();
      expect(messenger.mailTabs.getSelectedMessages).not.toHaveBeenCalled();
      expect(messenger.messages.delete).toHaveBeenCalledExactlyOnceWith([9]);
    });

    it('falls back to selected messages when the display API rejects', async () => {
      const { messenger, execute } = await setupExecution({
        messageDisplay: {
          getDisplayedMessages: vi.fn().mockRejectedValue(new Error('not displayed'))
        },
        mailTabs: { getSelectedMessages: vi.fn().mockResolvedValue({ messages: [{ id: 3 }] }) }
      });
      await expect(execute()).resolves.toMatchObject({ success: true, messageCount: 1 });
      expect(messenger.messages.delete).toHaveBeenCalledExactlyOnceWith([3]);
    });

    it('reports no selection if both message APIs reject', async () => {
      const { messenger, execute } = await setupExecution({
        messageDisplay: {
          getDisplayedMessages: vi.fn().mockRejectedValue(new Error('display failed'))
        },
        mailTabs: { getSelectedMessages: vi.fn().mockRejectedValue(new Error('selection failed')) }
      });
      await expect(execute()).resolves.toEqual({
        success: false,
        errors: ['errorNoMessageSelected']
      });
      expect(messenger.messages.delete).not.toHaveBeenCalled();
    });

    it('avoids message APIs when no tab is available', async () => {
      const { messenger, execute } = await setupExecution();
      await expect(execute(null)).resolves.toEqual({
        success: false,
        errors: ['errorNoMessageSelected']
      });
      expect(messenger.messageDisplay.getDisplayedMessages).not.toHaveBeenCalled();
      expect(messenger.mailTabs.getSelectedMessages).not.toHaveBeenCalled();
    });

    it('reports first-action rejection and does not run later actions', async () => {
      const { messenger, execute } = await setupExecution(
        {
          messageDisplay: {
            getDisplayedMessages: vi.fn().mockResolvedValue({ messages: [{ id: 1 }] })
          },
          messages: { delete: vi.fn().mockRejectedValue(new Error('permission denied')) }
        },
        [{ id: 's1', type: 'step', actions: [{ type: 'delete' }, { type: 'archive' }] }]
      );
      await expect(execute()).resolves.toEqual({
        success: false,
        anySucceeded: false,
        messageCount: 1,
        results: [{ action: 'delete', success: false, error: 'permission denied' }],
        errors: ['permission denied']
      });
      expect(messenger.messages.archive).not.toHaveBeenCalled();
    });

    it('awaits completion of one action before starting the next', async () => {
      const firstAction = Promise.withResolvers();
      const started = Promise.withResolvers();
      const { messenger, execute } = await setupExecution(
        {
          messageDisplay: {
            getDisplayedMessages: vi.fn().mockResolvedValue({ messages: [{ id: 1 }] })
          },
          messages: {
            delete: vi.fn(() => {
              started.resolve();
              return firstAction.promise;
            })
          }
        },
        [{ id: 's1', type: 'step', actions: [{ type: 'delete' }, { type: 'archive' }] }]
      );
      const execution = execute();
      await started.promise;
      expect(messenger.messages.delete).toHaveBeenCalledTimes(1);
      expect(messenger.messages.archive).not.toHaveBeenCalled();
      firstAction.resolve();
      await expect(execution).resolves.toMatchObject({ success: true });
      expect(messenger.messages.archive).toHaveBeenCalledExactlyOnceWith([1]);
    });

    it('marks each selected message unread', async () => {
      const { messenger, execute } = await setupExecution(
        {
          mailTabs: {
            getSelectedMessages: vi.fn().mockResolvedValue({ messages: [{ id: 1 }, { id: 2 }] })
          }
        },
        [{ id: 's1', type: 'step', actions: [{ type: 'mark_unread' }] }]
      );
      await expect(execute()).resolves.toMatchObject({ success: true, messageCount: 2 });
      expect(messenger.messages.update.mock.calls).toEqual([
        [1, { read: false }],
        [2, { read: false }]
      ]);
    });
  });

  describe('storage failures', () => {
    it.each([
      { type: 'SAVE_QUICK_STEPS', steps: [] },
      { type: 'SAVE_SETTINGS', settings: {} }
    ])('does not report success for a rejected $type write', async (message) => {
      const { listener } = await loadBackground({
        storage: { local: { set: vi.fn().mockRejectedValue(new Error('disk full')) } }
      });
      await expect(listener(message)).rejects.toThrow('disk full');
    });
  });

  describe('unrecognized message types', () => {
    it('returns undefined instead of throwing', async () => {
      const { listener } = await loadBackground();

      const result = await listener({ type: 'SOMETHING_UNKNOWN' });

      expect(result).toBeUndefined();
    });
  });
});
