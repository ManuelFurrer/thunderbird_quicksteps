// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createMessengerMock } from '../helpers/messenger-mock.js';
import { createSendMessageRouter } from '../helpers/send-message-router.js';
import {
  initializePage,
  resetDomTest,
  settleUi,
  useDomTestLifecycle
} from '../helpers/dom-test.js';
import { DEFAULT_SETTINGS } from '../../src/utils/quickstep-settings.js';

useDomTestLifecycle();

const popupHtmlPath = resolve(process.cwd(), 'src/popup/popup.html');
const popupHtml = readFileSync(popupHtmlPath, 'utf-8');
const popupBody = popupHtml.match(/<body>([\s\S]*)<\/body>/)[1];

async function mountPopup({
  steps = [],
  settings,
  executeResult,
  onExecute,
  mailTab,
  mailTabsQuery,
  messengerOverrides = {},
  routerOverrides = {}
} = {}) {
  document.documentElement.innerHTML = `<body>${popupBody}</body>`;

  const sendMessage = createSendMessageRouter({
    GET_QUICK_STEPS: () => JSON.parse(JSON.stringify(steps)),
    GET_SETTINGS: () => ({ ...DEFAULT_SETTINGS, ...settings }),
    EXECUTE_QUICK_STEP: (message) => {
      onExecute?.(message);
      return executeResult ?? { success: true, anySucceeded: true, messageCount: 1, errors: [] };
    },
    ...routerOverrides
  });

  const resolvedQueryFn = mailTabsQuery ?? vi.fn(() => [mailTab ?? { tabId: 13 }]);

  const messenger = createMessengerMock({
    runtime: { sendMessage, openOptionsPage: vi.fn() },
    mailTabs: { query: resolvedQueryFn },
    ...messengerOverrides
  });
  vi.stubGlobal('messenger', messenger);

  vi.spyOn(window, 'close').mockImplementation(() => {});

  await initializePage(() => import('../../src/popup/popup.js'));

  return { messenger };
}

describe('popup', () => {
  it('does not reinitialize an earlier mount or attach duplicate button handlers', async () => {
    const first = await mountPopup();
    expect(first.messenger.runtime.sendMessage).toHaveBeenCalledTimes(2);
    resetDomTest();
    const second = await mountPopup({
      steps: [{ id: 's1', name: 'Archive', actions: [{ type: 'archive' }] }]
    });
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await settleUi();
    expect(first.messenger.runtime.sendMessage).toHaveBeenCalledTimes(2);
    expect(second.messenger.runtime.sendMessage).toHaveBeenCalledTimes(2);
    document.querySelector('.step-btn').click();
    await settleUi();
    expect(
      second.messenger.runtime.sendMessage.mock.calls.filter(
        ([message]) => message.type === 'EXECUTE_QUICK_STEP'
      )
    ).toEqual([[{ type: 'EXECUTE_QUICK_STEP', quickStepId: 's1', tabId: 13 }]]);
  });

  describe('rendering', () => {
    it('renders a button per enabled quick step with name and action summary', async () => {
      await mountPopup({
        steps: [
          {
            id: 's1',
            name: 'Archive & Read',
            color: '#4CAF50',
            actions: [{ type: 'mark_read' }, { type: 'archive' }]
          }
        ]
      });

      const container = document.getElementById('steps-container');
      expect(container.classList.contains('hidden')).toBe(false);
      expect(document.getElementById('empty-state').classList.contains('hidden')).toBe(true);

      const buttons = container.querySelectorAll('.step-btn');
      expect(buttons).toHaveLength(1);
      expect(buttons[0].querySelector('.step-name').textContent).toBe('Archive & Read');
      expect(buttons[0].querySelector('.step-desc').textContent).toContain('→');
    });

    it('shows the empty state when there are no steps', async () => {
      await mountPopup({ steps: [] });

      expect(document.getElementById('empty-state').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('steps-container').classList.contains('hidden')).toBe(true);
    });

    it('shows an error status when loading steps fails', async () => {
      await mountPopup({
        routerOverrides: { GET_QUICK_STEPS: () => Promise.reject(new Error('network down')) }
      });

      const statusBar = document.getElementById('status-bar');
      expect(statusBar.classList.contains('hidden')).toBe(false);
      expect(statusBar.className).toContain('notify-error');
    });
  });

  describe('account filtering', () => {
    it('falls back to the displayed message account when the mail tab has no folder', async () => {
      const { messenger } = await mountPopup({
        messengerOverrides: {
          messageDisplay: {
            getDisplayedMessages: vi
              .fn()
              .mockResolvedValue({ messages: [{ folder: { accountId: 'message-account' } }] })
          }
        }
      });
      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith({
        type: 'GET_QUICK_STEPS',
        onlyEnabled: true,
        accountId: 'message-account'
      });
    });

    it('passes the accountId from the displayed folder to GET_QUICK_STEPS', async () => {
      const { messenger } = await mountPopup({
        steps: [],
        mailTab: { tabId: 13, displayedFolder: { accountId: 'acct-gmail' } }
      });

      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'GET_QUICK_STEPS',
          onlyEnabled: true,
          accountId: 'acct-gmail'
        })
      );
    });

    it('passes accountId: null when the active tab has no displayed folder', async () => {
      const { messenger } = await mountPopup({
        steps: [],
        mailTab: { tabId: 13 }
      });

      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'GET_QUICK_STEPS',
          accountId: null
        })
      );
    });

    it('passes accountId: null when mailTabs.query throws', async () => {
      const { messenger } = await mountPopup({
        steps: [],
        mailTabsQuery: vi.fn(() => {
          throw new Error('no mail tab access');
        })
      });

      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'GET_QUICK_STEPS',
          accountId: null
        })
      );
    });

    it('passes accountId: null when mailTabs.query returns an empty array', async () => {
      const { messenger } = await mountPopup({
        steps: [],
        mailTabsQuery: vi.fn(() => [])
      });

      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'GET_QUICK_STEPS',
          accountId: null
        })
      );
    });
  });

  describe('executing', () => {
    it.each(['empty', 'rejected'])(
      'reports a missing active tab when tabs.query is %s',
      async (mode) => {
        const onExecute = vi.fn();
        await mountPopup({
          steps: [{ id: 's1', name: 'Step', actions: [{ type: 'flag' }] }],
          onExecute,
          messengerOverrides: {
            tabs: {
              query:
                mode === 'empty'
                  ? vi.fn().mockResolvedValue([])
                  : vi.fn().mockRejectedValue(new Error('tabs unavailable'))
            }
          }
        });
        const button = document.querySelector('.step-btn');
        button.click();
        await settleUi();
        expect(onExecute).not.toHaveBeenCalled();
        expect(document.getElementById('status-bar').textContent).toBe('statusNoMailTab');
        expect(button.disabled).toBe(false);
        expect(button.classList.contains('executing')).toBe(false);
      }
    );

    it('disables the button during execution and restores it after a rejected request', async () => {
      const pending = Promise.withResolvers();
      const execute = vi.fn(() => pending.promise);
      await mountPopup({
        steps: [{ id: 's1', name: 'Step', actions: [{ type: 'flag' }] }],
        settings: { autoClosePopup: true },
        routerOverrides: { EXECUTE_QUICK_STEP: execute }
      });
      const button = document.querySelector('.step-btn');
      button.click();
      await settleUi();
      expect(button.disabled).toBe(true);
      expect(button.classList.contains('executing')).toBe(true);
      button.click();
      expect(execute).toHaveBeenCalledTimes(1);
      pending.reject(new Error('execution failed'));
      await settleUi();
      expect(document.getElementById('status-bar').textContent).toBe(
        'statusError:execution failed'
      );
      expect(button.disabled).toBe(false);
      expect(button.classList.contains('executing')).toBe(false);
      expect(window.close).not.toHaveBeenCalled();
    });

    it.each([
      { success: false, anySucceeded: true, messageCount: 1, errors: ['partial failure'] },
      { success: false, anySucceeded: false, errors: ['failure'] },
      { success: false, anySucceeded: false, errors: [] }
    ])('keeps the popup open after an unsuccessful run: %j', async (executeResult) => {
      await mountPopup({
        steps: [{ id: 's1', name: 'Step', actions: [{ type: 'flag' }] }],
        settings: { autoClosePopup: true },
        executeResult
      });
      document.querySelector('.step-btn').click();
      await settleUi();
      expect(window.close).not.toHaveBeenCalled();
      expect(document.querySelector('.step-btn').disabled).toBe(false);
      expect(document.getElementById('status-bar').className).toContain(
        executeResult.anySucceeded ? 'notify-warning' : 'notify-error'
      );
      if (!executeResult.errors.length)
        expect(document.getElementById('status-bar').textContent).toBe('statusActionFailed');
    });

    it("executes a quick step immediately when it doesn't require confirmation", async () => {
      const onExecute = vi.fn();
      const { messenger } = await mountPopup({
        steps: [{ id: 's1', name: 'Archive', actions: [{ type: 'archive' }] }],
        onExecute,
        executeResult: { success: true, anySucceeded: true, messageCount: 3, errors: [] }
      });

      document.querySelector('.step-btn').click();
      await settleUi();

      expect(onExecute).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'EXECUTE_QUICK_STEP', quickStepId: 's1', tabId: 13 })
      );
      const statusBar = document.getElementById('status-bar');
      expect(statusBar.classList.contains('hidden')).toBe(false);
      expect(statusBar.className).toContain('notify-success');
      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith({
        type: 'EXECUTE_QUICK_STEP',
        quickStepId: 's1',
        tabId: 13
      });
    });

    it('asks for confirmation before executing a step that requires it, and skips execution on cancel', async () => {
      const onExecute = vi.fn();
      await mountPopup({
        steps: [
          { id: 's1', name: 'Delete', requireConfirmation: true, actions: [{ type: 'delete' }] }
        ],
        onExecute
      });

      document.querySelector('.step-btn').click();
      await settleUi();

      const overlay = document.getElementById('confirm-overlay');
      expect(overlay.classList.contains('hidden')).toBe(false);

      document.getElementById('confirm-cancel').click();
      await settleUi();

      expect(overlay.classList.contains('hidden')).toBe(true);
      expect(onExecute).not.toHaveBeenCalled();
    });

    it('executes the step after confirming', async () => {
      const onExecute = vi.fn();
      await mountPopup({
        steps: [
          { id: 's1', name: 'Delete', requireConfirmation: true, actions: [{ type: 'delete' }] }
        ],
        onExecute
      });

      document.querySelector('.step-btn').click();
      await settleUi();
      document.getElementById('confirm-run').click();
      await settleUi();

      expect(onExecute).toHaveBeenCalledTimes(1);
    });

    it('shows a warning status when some but not all actions succeeded', async () => {
      await mountPopup({
        steps: [{ id: 's1', name: 'Step', actions: [{ type: 'archive' }] }],
        executeResult: {
          success: false,
          anySucceeded: true,
          messageCount: 2,
          errors: ['Something failed']
        }
      });

      document.querySelector('.step-btn').click();
      await settleUi();

      const statusBar = document.getElementById('status-bar');
      expect(statusBar.className).toContain('notify-warning');
    });

    it('shows an error status when execution fully fails', async () => {
      await mountPopup({
        steps: [{ id: 's1', name: 'Step', actions: [{ type: 'archive' }] }],
        executeResult: {
          success: false,
          anySucceeded: false,
          messageCount: 0,
          errors: ['No message selected']
        }
      });

      document.querySelector('.step-btn').click();
      await settleUi();

      const statusBar = document.getElementById('status-bar');
      expect(statusBar.className).toContain('notify-error');
    });

    it('closes the popup after a successful run when autoClosePopup is enabled', async () => {
      await mountPopup({
        steps: [{ id: 's1', name: 'Step', actions: [{ type: 'archive' }] }],
        settings: { autoClosePopup: true },
        executeResult: { success: true, anySucceeded: true, messageCount: 1, errors: [] }
      });

      document.querySelector('.step-btn').click();
      await settleUi();

      expect(window.close).toHaveBeenCalledTimes(1);
    });

    it('does not close the popup after a run when autoClosePopup is disabled', async () => {
      await mountPopup({
        steps: [{ id: 's1', name: 'Step', actions: [{ type: 'archive' }] }],
        settings: { autoClosePopup: false },
        executeResult: { success: true, anySucceeded: true, messageCount: 1, errors: [] }
      });

      document.querySelector('.step-btn').click();
      await settleUi();

      expect(window.close).not.toHaveBeenCalled();
    });

    it('opens the options page and closes the popup when clicking the settings button', async () => {
      const { messenger } = await mountPopup({ steps: [] });

      document.getElementById('btn-settings').click();

      expect(messenger.runtime.openOptionsPage).toHaveBeenCalledExactlyOnceWith();
      expect(window.close).toHaveBeenCalledTimes(1);
    });

    it("opens the options page from the empty state's 'create first' button", async () => {
      const { messenger } = await mountPopup({ steps: [] });

      document.getElementById('createFirstBtn').click();

      expect(messenger.runtime.openOptionsPage).toHaveBeenCalledExactlyOnceWith();
      expect(window.close).toHaveBeenCalledTimes(1);
    });
  });

  describe('folders, icons and search', () => {
    const archive = { id: 'archive', name: 'Archive', actions: [{ type: 'archive' }], icon: '⭐' };
    const read = { id: 'read', name: 'Read', actions: [{ type: 'mark_read' }] };
    const tree = [
      {
        id: 'work',
        type: 'folder',
        name: 'Work',
        children: [
          archive,
          { id: 'flat', type: 'folder', name: 'Flat', isFlattened: true, children: [read] }
        ]
      },
      { id: 'empty', type: 'folder', name: 'Empty', children: [] }
    ];

    it('renders grouped folders, flattens configured folders, omits empty folders and displays icons', async () => {
      await mountPopup({ steps: tree });
      expect(
        [...document.querySelectorAll('.folder-group-name')].map((element) => element.textContent)
      ).toEqual(['Work']);
      expect(
        [...document.querySelectorAll('.step-name')].map((element) => element.textContent)
      ).toEqual(['Archive', 'Read']);
      expect(document.querySelector('.folder-group').open).toBe(true);
      const icon = document.querySelector('.step-icon');
      expect(icon.textContent).toBe('⭐');
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(document.querySelectorAll('.step-icon')).toHaveLength(1);
    });

    it.each([
      [{ showSearchBar: true, searchBarMinSteps: 1 }, true],
      [{ showSearchBar: true, searchBarMinSteps: 2 }, false],
      [{ showSearchBar: false, searchBarMinSteps: 0 }, false]
    ])(
      'uses nested step counts and settings for search visibility: %j',
      async (settings, visible) => {
        await mountPopup({ steps: tree, settings });
        expect(document.getElementById('search-bar').classList.contains('hidden')).toBe(!visible);
      }
    );

    it('debounces the latest query, preserves matching ancestors and recovers from no results', async () => {
      await mountPopup({ steps: tree, settings: { searchBarMinSteps: 0 } });
      const input = document.getElementById('search-input');
      const names = () =>
        [...document.querySelectorAll('.step-name')].map((element) => element.textContent);
      input.value = 'archive';
      input.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(100);
      input.value = 'read';
      input.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(149);
      expect(names()).toEqual(['Archive', 'Read']);
      await vi.advanceTimersByTimeAsync(1);
      expect(names()).toEqual(['Read']);
      expect(document.querySelector('.folder-group-name').textContent).toBe('Work');
      input.value = 'missing';
      input.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(150);
      expect(document.getElementById('search-empty').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('empty-state').classList.contains('hidden')).toBe(true);
      input.value = '';
      input.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(150);
      expect(names()).toEqual(['Archive', 'Read']);
      expect(document.getElementById('search-empty').classList.contains('hidden')).toBe(true);
    });

    it('uses default settings when settings loading rejects', async () => {
      await mountPopup({
        steps: [archive],
        routerOverrides: { GET_SETTINGS: () => Promise.reject(new Error('settings unavailable')) }
      });
      expect(document.querySelector('.step-name').textContent).toBe('Archive');
      expect(document.getElementById('loading').classList.contains('hidden')).toBe(true);
      document.querySelector('.step-btn').click();
      await settleUi();
      expect(window.close).not.toHaveBeenCalled();
    });
  });
});
