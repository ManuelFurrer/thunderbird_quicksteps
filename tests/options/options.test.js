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
  stubProperty,
  useDomTestLifecycle
} from '../helpers/dom-test.js';
import { DEFAULT_SETTINGS } from '../../src/utils/quickstep-settings.js';

useDomTestLifecycle();

const optionsHtmlPath = resolve(process.cwd(), 'src/options/options.html');
const optionsHtml = readFileSync(optionsHtmlPath, 'utf-8');
const optionsBody = optionsHtml.match(/<body>([\s\S]*)<\/body>/)[1];

const FOLDERS = [
  { accountId: 'a1', accountName: 'Work', id: 'f1', name: 'Inbox', path: '/Inbox' },
  { accountId: 'a1', accountName: 'Work', id: 'f2', name: 'Archive', path: '/Archive' }
];

async function mountOptions({
  steps = [],
  settings,
  folders = FOLDERS,
  routerOverrides = {},
  accounts = []
} = {}) {
  document.documentElement.innerHTML = `<body>${optionsBody}</body>`;

  let currentSteps = steps;

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const sendMessage = createSendMessageRouter({
    GET_QUICK_STEPS: () => clone(currentSteps),
    GET_SETTINGS: () => clone({ ...DEFAULT_SETTINGS, ...settings }),
    GET_ALL_FOLDERS: () => clone(folders),
    GET_ACCOUNTS: () => clone(accounts),
    SAVE_QUICK_STEPS: (message) => {
      currentSteps = clone(message.steps);
      return { success: true };
    },
    SAVE_SETTINGS: () => ({ success: true }),
    ...routerOverrides
  });

  const messenger = createMessengerMock({ runtime: { sendMessage } });
  vi.stubGlobal('messenger', messenger);

  stubProperty(
    window.URL,
    'createObjectURL',
    vi.fn(() => 'blob:mock-url')
  );
  stubProperty(window.URL, 'revokeObjectURL', vi.fn());
  vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  stubProperty(window.HTMLElement.prototype, 'scrollIntoView', vi.fn());

  await initializePage(() => import('../../src/options/options.js'));

  return { messenger, getSteps: () => currentSteps };
}

function setInputFiles(input, file) {
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
}

async function openStep(id) {
  document.querySelector(`.step-item[data-id="${id}"]`).click();
  await settleUi();
}

describe('options page', () => {
  it('does not reload an earlier page when a new page is mounted', async () => {
    const first = await mountOptions();
    expect(first.messenger.runtime.sendMessage).toHaveBeenCalledTimes(4);
    resetDomTest();
    const second = await mountOptions();
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await settleUi();
    expect(first.messenger.runtime.sendMessage).toHaveBeenCalledTimes(4);
    expect(second.messenger.runtime.sendMessage).toHaveBeenCalledTimes(4);
    document.getElementById('btn-new-step').click();
    await settleUi();
    expect(document.querySelectorAll('.step-item')).toHaveLength(1);
  });

  describe('rendering', () => {
    it('renders existing steps in the sidebar and shows the placeholder initially', async () => {
      await mountOptions({
        steps: [
          {
            id: 's1',
            name: 'Archive',
            color: '#4CAF50',
            enabled: true,
            actions: [{ type: 'archive' }]
          },
          {
            id: 's2',
            name: 'Trash',
            color: '#f44336',
            enabled: false,
            actions: [{ type: 'delete' }]
          }
        ]
      });

      const items = document.querySelectorAll('.step-item');
      expect(items).toHaveLength(2);
      expect(items[0].querySelector('.step-item-name').textContent).toBe('Archive');
      expect(items[1].classList.contains('step-item-disabled')).toBe(true);

      expect(document.getElementById('editor-placeholder').classList.contains('hidden')).toBe(
        false
      );
      expect(document.getElementById('editor').classList.contains('hidden')).toBe(true);
    });

    it('shows the sidebar empty state when there are no steps', async () => {
      await mountOptions({ steps: [] });

      expect(document.getElementById('sidebar-empty').classList.contains('hidden')).toBe(false);
    });
  });

  describe('sidebar actions', () => {
    it('clicking a sidebar step opens it in the editor with its values', async () => {
      await mountOptions({
        steps: [
          {
            id: 's1',
            type: 'step',
            name: 'Archive',
            color: '#4CAF50',
            enabled: true,
            requireConfirmation: true,
            actions: [{ type: 'archive' }]
          }
        ]
      });

      await openStep('s1');

      expect(document.getElementById('editor').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('step-name').value).toBe('Archive');
      expect(document.getElementById('step-require-confirmation').checked).toBe(true);
      expect(document.getElementById('step-enabled').checked).toBe(true);
    });

    it('creates a new blank step and focuses the name field on new step click', async () => {
      await mountOptions({ steps: [] });

      document.getElementById('btn-new-step').click();
      await settleUi();

      expect(document.getElementById('editor').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('step-name').value).toBe('');
      expect(document.querySelectorAll('.step-item')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(50);
      expect(document.activeElement).toBe(document.getElementById('step-name'));
    });

    it('refuses to save a step without a name', async () => {
      await mountOptions({ steps: [] });
      document.getElementById('btn-new-step').click();
      await settleUi();

      document.getElementById('btn-save').click();
      await settleUi();

      const toast = document.getElementById('toast');
      expect(toast.className).toContain('notify-error');
    });

    it('refuses to save a move action with no destination folder selected', async () => {
      await mountOptions({ steps: [] });
      document.getElementById('btn-new-step').click();
      await settleUi();
      document.getElementById('step-name').value = 'My Step';
      document.getElementById('step-name').dispatchEvent(new window.Event('input'));

      document.querySelector('.action-type-select').value = 'move';
      document.querySelector('.action-type-select').dispatchEvent(new window.Event('change'));
      await settleUi();

      document.getElementById('btn-save').click();
      await settleUi();

      expect(document.getElementById('toast').className).toContain('notify-error');
    });

    it('persists a valid step and reflects it in the sidebar', async () => {
      const { getSteps, messenger } = await mountOptions({ steps: [] });
      document.getElementById('btn-new-step').click();
      await settleUi();

      document.getElementById('step-name').value = 'My New Step';
      document.getElementById('step-name').dispatchEvent(new window.Event('input'));

      document.getElementById('btn-save').click();
      await settleUi();

      expect(document.getElementById('toast').className).toContain('notify-success');
      expect(getSteps()).toHaveLength(1);
      expect(getSteps()[0].name).toBe('My New Step');
      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'SAVE_QUICK_STEPS' })
      );

      const sidebarName = document.querySelector('.step-item-name');
      expect(sidebarName.textContent).toBe('My New Step');
    });
  });

  describe('quickstep settings', () => {
    it('adds, removes and reorders actions with the up/down/remove buttons', async () => {
      await mountOptions({
        steps: [
          { id: 's1', type: 'step', name: 'Step', enabled: true, actions: [{ type: 'archive' }] }
        ]
      });
      await openStep('s1');

      document.getElementById('btn-add-action').click();

      const rows = () => document.querySelectorAll('.action-row');

      expect(rows()).toHaveLength(2);
      const actionTypes = () => [...rows()].map((row) => row.querySelector('select').value);
      expect(actionTypes()).toEqual(['archive', 'mark_read']);

      rows()[1].querySelector('.action-btn:not(.remove)').click();
      expect(actionTypes()).toEqual(['mark_read', 'archive']);

      rows()[0].querySelectorAll('.action-btn:not(.remove)')[1].click();
      expect(actionTypes()).toEqual(['archive', 'mark_read']);

      rows()[0].querySelector('.action-btn.remove').click();
      expect(actionTypes()).toEqual(['mark_read']);
    });

    it("toggling enabled updates the sidebar item's disabled styling immediately", async () => {
      await mountOptions({
        steps: [
          { id: 's1', type: 'step', name: 'Step', enabled: true, actions: [{ type: 'mark_read' }] }
        ]
      });
      await openStep('s1');

      const checkbox = document.getElementById('step-enabled');
      checkbox.checked = false;
      checkbox.dispatchEvent(new window.Event('change'));

      expect(
        document.querySelector('.step-item[data-id="s1"]').classList.contains('step-item-disabled')
      ).toBe(true);
    });

    it('updates the color swatch and sidebar name color when picking a color', async () => {
      await mountOptions({
        steps: [
          {
            id: 's1',
            type: 'step',
            name: 'Step',
            color: '#0078D4',
            enabled: true,
            actions: [{ type: 'mark_read' }]
          }
        ]
      });
      await openStep('s1');

      const colorInput = document.getElementById('step-color');
      colorInput.value = '#ff0000';
      colorInput.dispatchEvent(new window.Event('input'));

      expect(document.getElementById('color-swatch').style.backgroundColor).toBe('rgb(255, 0, 0)');
      expect(document.querySelector('.step-item-name').style.color).toBe('rgb(255, 0, 0)');
    });

    it('asks for confirmation before deleting a step, and removes it once confirmed', async () => {
      const { getSteps } = await mountOptions({
        steps: [
          {
            id: 's1',
            type: 'step',
            name: 'DeleteMe',
            enabled: true,
            actions: [{ type: 'mark_read' }]
          }
        ]
      });
      await openStep('s1');

      document.getElementById('btn-delete-step').click();
      expect(document.getElementById('confirm-overlay').classList.contains('hidden')).toBe(false);

      document.getElementById('confirm-cancel').click();
      expect(getSteps()).toHaveLength(1);

      document.getElementById('btn-delete-step').click();
      document.getElementById('confirm-ok').click();
      await settleUi();

      expect(getSteps()).toHaveLength(0);
      expect(document.getElementById('editor').classList.contains('hidden')).toBe(true);
    });

    it('autosaves the current step when navigating to another one', async () => {
      const { getSteps } = await mountOptions({
        steps: [
          {
            id: 's1',
            type: 'step',
            name: 'First',
            enabled: true,
            actions: [{ type: 'mark_read' }]
          },
          {
            id: 's2',
            type: 'step',
            name: 'Second',
            enabled: true,
            actions: [{ type: 'mark_read' }]
          }
        ]
      });
      await openStep('s1');

      document.getElementById('step-name').value = 'First (edited)';
      document.getElementById('step-name').dispatchEvent(new window.Event('input'));

      await openStep('s2');

      expect(getSteps().find((s) => s.id === 's1').name).toBe('First (edited)');
    });

    it('discards a brand new, untouched step when navigating away without saving', async () => {
      const { getSteps } = await mountOptions({
        steps: [
          { id: 's1', type: 'step', name: 'First', enabled: true, actions: [{ type: 'mark_read' }] }
        ]
      });

      document.getElementById('btn-new-step').click();
      await settleUi();
      expect(document.querySelectorAll('.step-item')).toHaveLength(2);

      await openStep('s1');

      expect(document.querySelectorAll('.step-item')).toHaveLength(1);
      expect(getSteps()).toHaveLength(1);
      expect(getSteps()[0].id).toBe('s1');
    });
  });

  describe('account filter', () => {
    const ACCOUNTS = [
      { id: 'a1', name: 'Gmail' },
      { id: 'a2', name: 'Outlook' },
      { id: 'a3', name: 'Work IMAP' }
    ];
    const BASE_STEP = {
      id: 's1',
      type: 'step',
      name: 'Step',
      enabled: true,
      actions: [{ type: 'mark_read' }]
    };

    it('hides the account filter when fewer than 2 accounts are returned', async () => {
      await mountOptions({
        steps: [BASE_STEP],
        accounts: [{ id: 'a1', name: 'Gmail' }]
      });
      await openStep('s1');

      expect(document.getElementById('account-filter-group').classList.contains('hidden')).toBe(
        true
      );
    });

    it('hides the account filter when no accounts are returned', async () => {
      await mountOptions({ steps: [BASE_STEP], accounts: [] });
      await openStep('s1');

      expect(document.getElementById('account-filter-group').classList.contains('hidden')).toBe(
        true
      );
    });

    it('shows the account filter when 2 or more accounts exist', async () => {
      await mountOptions({ steps: [BASE_STEP], accounts: ACCOUNTS });
      await openStep('s1');

      expect(document.getElementById('account-filter-group').classList.contains('hidden')).toBe(
        false
      );
    });

    it('renders one checkbox per account', async () => {
      await mountOptions({ steps: [BASE_STEP], accounts: ACCOUNTS });
      await openStep('s1');

      const checkboxes = document.querySelectorAll('#account-filter-list input[type=checkbox]');
      expect(checkboxes).toHaveLength(3);
    });

    it('checks all accounts by default when the step has no accountIds', async () => {
      await mountOptions({ steps: [BASE_STEP], accounts: ACCOUNTS });
      await openStep('s1');

      const checkboxes = [
        ...document.querySelectorAll('#account-filter-list input[type=checkbox]')
      ];
      expect(checkboxes.every((cb) => cb.checked)).toBe(true);
    });

    it('shows the "all accounts" label when all accounts are checked', async () => {
      await mountOptions({ steps: [BASE_STEP], accounts: ACCOUNTS });
      await openStep('s1');

      expect(document.getElementById('account-selector-label').textContent).toBe(
        'optionsAccountsAll'
      );
    });

    it('pre-checks only the accounts listed in an existing step accountIds', async () => {
      const restrictedStep = { ...BASE_STEP, accountIds: ['a1', 'a3'] };
      await mountOptions({ steps: [restrictedStep], accounts: ACCOUNTS });
      await openStep('s1');

      const checkboxes = [
        ...document.querySelectorAll('#account-filter-list input[type=checkbox]')
      ];

      expect(checkboxes[0].checked).toBe(true);
      expect(checkboxes[1].checked).toBe(false);
      expect(checkboxes[2].checked).toBe(true);
    });

    it('shows the account name when exactly one account is selected', async () => {
      const restrictedStep = { ...BASE_STEP, accountIds: ['a2'] };
      await mountOptions({ steps: [restrictedStep], accounts: ACCOUNTS });
      await openStep('s1');

      expect(document.getElementById('account-selector-label').textContent).toBe('Outlook');
    });

    it('shows both account names joined with a comma when exactly two are selected', async () => {
      const restrictedStep = { ...BASE_STEP, accountIds: ['a1', 'a3'] };
      await mountOptions({ steps: [restrictedStep], accounts: ACCOUNTS });
      await openStep('s1');

      expect(document.getElementById('account-selector-label').textContent).toBe(
        'Gmail, Work IMAP'
      );
    });

    it('shows the count label when more than two but not all accounts are selected', async () => {
      const restrictedStep = { ...BASE_STEP, accountIds: ['a1', 'a2', 'a3'] };
      await mountOptions({
        steps: [restrictedStep],
        accounts: [...ACCOUNTS, { id: 'a4', name: 'Side Project' }]
      });
      await openStep('s1');

      expect(document.getElementById('account-selector-label').textContent).toBe(
        'optionsAccountsCount:3,4'
      );
    });

    it('updates accountIds and the selector label when an account is unchecked', async () => {
      await mountOptions({ steps: [BASE_STEP], accounts: ACCOUNTS });
      await openStep('s1');

      expect(document.getElementById('account-selector-label').textContent).toBe(
        'optionsAccountsAll'
      );

      const checkboxes = [
        ...document.querySelectorAll('#account-filter-list input[type=checkbox]')
      ];
      checkboxes[1].checked = false; // uncheck Outlook (a2)
      checkboxes[1].dispatchEvent(new window.Event('change'));

      // 2 remaining: Gmail and Work IMAP
      expect(document.getElementById('account-selector-label').textContent).toBe(
        'Gmail, Work IMAP'
      );
    });

    it('sets accountIds back to null when all accounts are re-checked', async () => {
      const restrictedStep = { ...BASE_STEP, accountIds: ['a1'] };
      await mountOptions({ steps: [restrictedStep], accounts: ACCOUNTS });
      await openStep('s1');

      expect(document.getElementById('account-selector-label').textContent).toBe('Gmail');

      const checkboxes = [
        ...document.querySelectorAll('#account-filter-list input[type=checkbox]')
      ];
      checkboxes[1].checked = true;
      checkboxes[1].dispatchEvent(new window.Event('change'));
      checkboxes[2].checked = true;
      checkboxes[2].dispatchEvent(new window.Event('change'));

      expect(document.getElementById('account-selector-label').textContent).toBe(
        'optionsAccountsAll'
      );
    });

    it('prevents unchecking the last remaining account', async () => {
      const restrictedStep = { ...BASE_STEP, accountIds: ['a2'] };
      await mountOptions({ steps: [restrictedStep], accounts: ACCOUNTS });
      await openStep('s1');

      const checkboxes = [
        ...document.querySelectorAll('#account-filter-list input[type=checkbox]')
      ];

      checkboxes[1].checked = false;
      checkboxes[1].dispatchEvent(new window.Event('change'));

      expect(checkboxes[1].checked).toBe(true);
    });

    it('persists accountIds when the step is saved', async () => {
      const { getSteps } = await mountOptions({ steps: [BASE_STEP], accounts: ACCOUNTS });
      await openStep('s1');

      expect(getSteps()[0].accountIds).toBe(undefined);

      const checkboxes = [
        ...document.querySelectorAll('#account-filter-list input[type=checkbox]')
      ];
      checkboxes[0].checked = false;
      checkboxes[0].dispatchEvent(new window.Event('change'));

      document.getElementById('btn-save').click();
      await settleUi();

      expect(getSteps()[0].accountIds).toEqual(['a2', 'a3']);
    });

    it('saves accountIds as null when all accounts remain checked', async () => {
      const { getSteps } = await mountOptions({ steps: [BASE_STEP], accounts: ACCOUNTS });
      await openStep('s1');

      const checkboxes = [
        ...document.querySelectorAll('#account-filter-list input[type=checkbox]')
      ];
      // Force an change first. Otherwise accountIds would be undefined
      checkboxes[0].checked = false;
      checkboxes[0].dispatchEvent(new window.Event('change'));

      checkboxes[0].checked = true;
      checkboxes[0].dispatchEvent(new window.Event('change'));

      document.getElementById('btn-save').click();
      await settleUi();

      expect(getSteps()[0].accountIds).toBeNull();
    });

    it('collapses the selector when navigating to a different step', async () => {
      const step2 = {
        id: 's2',
        type: 'step',
        name: 'Other',
        enabled: true,
        actions: [{ type: 'archive' }]
      };
      await mountOptions({ steps: [BASE_STEP, step2], accounts: ACCOUNTS });
      await openStep('s1');

      document.getElementById('account-selector').setAttribute('open', '');
      expect(document.getElementById('account-selector').hasAttribute('open')).toBe(true);

      await openStep('s2');

      expect(document.getElementById('account-selector').hasAttribute('open')).toBe(false);
    });

    it('reloads the correct account selection when switching between steps', async () => {
      const stepAll = { ...BASE_STEP, id: 's1', accountIds: null };
      const stepRestricted = {
        id: 's2',
        type: 'step',
        name: 'Restricted',
        enabled: true,
        actions: [{ type: 'archive' }],
        accountIds: ['a2']
      };
      await mountOptions({ steps: [stepAll, stepRestricted], accounts: ACCOUNTS });

      await openStep('s1');
      let checkboxes = [...document.querySelectorAll('#account-filter-list input[type=checkbox]')];
      expect(checkboxes.every((cb) => cb.checked)).toBe(true);

      await openStep('s2');
      checkboxes = [...document.querySelectorAll('#account-filter-list input[type=checkbox]')];
      expect(checkboxes[0].checked).toBe(false);
      expect(checkboxes[1].checked).toBe(true);
      expect(checkboxes[2].checked).toBe(false);
    });
  });

  describe('settings', () => {
    it('switches to the settings view and hides the editor footer', async () => {
      await mountOptions();

      document.getElementById('btn-nav-settings').click();
      await settleUi();

      expect(document.getElementById('settings-view').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('editor-footer').classList.contains('hidden')).toBe(true);
    });

    it('toggles auto-close popup', async () => {
      const { messenger } = await mountOptions({ steps: [], settings: { autoClosePopup: false } });

      document.getElementById('btn-nav-settings').click();
      await settleUi();

      const checkbox = document.getElementById('setting-auto-close-popup');
      expect(checkbox.checked).toBe(false);
      checkbox.checked = true;
      checkbox.dispatchEvent(new window.Event('change'));
      await settleUi();

      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith({
        type: 'SAVE_SETTINGS',
        settings: { ...DEFAULT_SETTINGS, autoClosePopup: true }
      });
    });

    it('exports steps as a downloadable JSON file', async () => {
      vi.setSystemTime(new Date('2026-11-13T12:00:00Z'));
      await mountOptions({
        steps: [{ id: 's1', name: 'Step', enabled: true, actions: [{ type: 'mark_read' }] }]
      });

      document.getElementById('btn-nav-settings').click();
      await settleUi();
      document.getElementById('btn-export-steps').click();

      expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
      const blob = window.URL.createObjectURL.mock.calls[0][0];
      expect(blob.type).toBe('application/json');
      expect(JSON.parse(await blob.text())).toEqual([
        { id: 's1', name: 'Step', enabled: true, actions: [{ type: 'mark_read' }] }
      ]);
      expect(window.HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
      const anchor = window.HTMLAnchorElement.prototype.click.mock.instances[0];
      expect(anchor.download).toBe('quicksteps-export-2026-11-13.json');
      expect(anchor.href).toBe('blob:mock-url');
      expect(anchor.isConnected).toBe(false);
      expect(window.URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:mock-url');
      expect(document.getElementById('toast').className).toContain('notify-success');
    });

    it('imports steps from a file, merging with existing steps after confirmation', async () => {
      const { getSteps } = await mountOptions({
        steps: [{ id: 's1', name: 'Existing', enabled: true, actions: [{ type: 'mark_read' }] }]
      });

      document.getElementById('btn-nav-settings').click();
      await settleUi();

      const importedRaw = [
        { name: 'Imported One', actions: [{ type: 'archive' }] },
        { name: 'Imported Two', actions: [{ type: 'flag' }] }
      ];
      const file = new window.File([JSON.stringify(importedRaw)], 'export.json', {
        type: 'application/json'
      });
      const input = document.getElementById('import-file-input');
      setInputFiles(input, file);
      input.dispatchEvent(new window.Event('change'));
      await settleUi();

      expect(document.getElementById('import-overlay').classList.contains('hidden')).toBe(false);

      document.getElementById('import-merge').click();
      await settleUi();

      expect(getSteps()).toHaveLength(3);
      expect(document.getElementById('toast').className).toContain('notify-success');
    });

    it('preserves accountIds from imported steps', async () => {
      const { getSteps } = await mountOptions({ steps: [] });

      document.getElementById('btn-nav-settings').click();
      await settleUi();

      const importedRaw = [
        { name: 'Restricted', actions: [{ type: 'archive' }], accountIds: ['a1', 'a2'] }
      ];
      const file = new window.File([JSON.stringify(importedRaw)], 'export.json', {
        type: 'application/json'
      });
      const input = document.getElementById('import-file-input');
      setInputFiles(input, file);
      input.dispatchEvent(new window.Event('change'));
      await settleUi();

      expect(getSteps()[0].accountIds).toEqual(['a1', 'a2']);
    });

    it('keeps the junk actions when importing', async () => {
      const { getSteps } = await mountOptions({ steps: [] });

      document.getElementById('btn-nav-settings').click();
      await settleUi();

      const importedRaw = [
        { name: 'Spam', actions: [{ type: 'mark_junk' }, { type: 'mark_not_junk' }] }
      ];
      const file = new window.File([JSON.stringify(importedRaw)], 'export.json', {
        type: 'application/json'
      });
      const input = document.getElementById('import-file-input');
      setInputFiles(input, file);
      input.dispatchEvent(new window.Event('change'));
      await settleUi();

      expect(getSteps()[0].actions).toEqual([{ type: 'mark_junk' }, { type: 'mark_not_junk' }]);
    });

    it('normalizes a missing accountIds on import to null', async () => {
      const { getSteps } = await mountOptions({ steps: [] });

      document.getElementById('btn-nav-settings').click();
      await settleUi();

      const importedRaw = [{ name: 'Global', actions: [{ type: 'flag' }] }];
      const file = new window.File([JSON.stringify(importedRaw)], 'export.json', {
        type: 'application/json'
      });
      const input = document.getElementById('import-file-input');
      setInputFiles(input, file);
      input.dispatchEvent(new window.Event('change'));
      await settleUi();

      expect(getSteps()[0].accountIds).toBeNull();
    });

    it("rejects a file that isn't a valid quick steps export", async () => {
      await mountOptions({ steps: [] });
      document.getElementById('btn-nav-settings').click();
      await settleUi();

      const file = new window.File(['not json'], 'bad.json', { type: 'application/json' });
      const input = document.getElementById('import-file-input');
      setInputFiles(input, file);
      input.dispatchEvent(new window.Event('change'));
      await settleUi();

      expect(document.getElementById('toast').className).toContain('notify-error');
    });
  });

  describe('folders and sidebar search', () => {
    const step = { id: 's1', type: 'step', name: 'Archive', actions: [{ type: 'archive' }] };
    const nested = { id: 'nested', type: 'folder', name: 'Nested', children: [step] };
    const folder = { id: 'folder', type: 'folder', name: 'Work', children: [nested] };

    it('creates and focuses a folder, then persists its name and flattened display setting', async () => {
      const { getSteps } = await mountOptions();
      document.getElementById('btn-new-folder').click();
      await settleUi();
      expect(getSteps()).toHaveLength(1);
      expect(getSteps()[0]).toMatchObject({ type: 'folder', children: [], isFlattened: false });
      await vi.advanceTimersByTimeAsync(50);
      expect(document.activeElement).toBe(document.getElementById('folder-editor-name'));
      const name = document.getElementById('folder-editor-name');
      name.value = 'Projects';
      name.dispatchEvent(new Event('input'));
      const flattened = document.getElementById('folder-display-mode');
      flattened.checked = true;
      flattened.dispatchEvent(new Event('change'));
      document.getElementById('btn-save').click();
      await settleUi();
      expect(getSteps()[0]).toMatchObject({ name: 'Projects', isFlattened: true });
      expect(document.getElementById('folder-display-hint').textContent).toBe(
        'optionsFolderFlatHint'
      );
      expect(document.querySelector('.folder-item .step-item-name').textContent).toBe('Projects');
    });

    it.each([
      [0, 'step'],
      [1, 'folder']
    ])('creates a nested %s with the correct parent', async (buttonIndex, type) => {
      const { getSteps } = await mountOptions({ steps: [{ ...folder, children: [] }] });
      document.querySelectorAll('.folder-add-btn')[buttonIndex].click();
      await settleUi();
      const input = document.getElementById(type === 'step' ? 'step-name' : 'folder-editor-name');
      input.value = 'New child';
      input.dispatchEvent(new Event('input'));
      document.getElementById('btn-save').click();
      await settleUi();
      expect(getSteps()).toHaveLength(1);
      expect(getSteps()[0].children).toHaveLength(1);
      expect(getSteps()[0].children[0]).toMatchObject({ type, name: 'New child' });
    });

    it('duplicates a complete folder tree with unique ids for every descendant', async () => {
      const { getSteps } = await mountOptions({ steps: [folder] });
      await openStep('folder');
      document.getElementById('btn-duplicate-step').click();
      await settleUi();
      const [original, duplicate] = getSteps();
      expect(getSteps()).toHaveLength(2);
      expect(original).toEqual(folder);
      expect(duplicate).toMatchObject({
        type: 'folder',
        name: 'optionsDuplicateCopyName:Work',
        children: [
          { name: 'Nested', children: [{ name: 'Archive', actions: [{ type: 'archive' }] }] }
        ]
      });
      const ids = [
        original.id,
        original.children[0].id,
        original.children[0].children[0].id,
        duplicate.id,
        duplicate.children[0].id,
        duplicate.children[0].children[0].id
      ];
      expect(new Set(ids).size).toBe(6);
      expect(ids.slice(3).every((id) => id.startsWith('qs_'))).toBe(true);
      expect(document.querySelector('.folder-item.active').dataset.id).toBe(duplicate.id);
    });

    it('cancels folder deletion, then deletes the folder while preserving its children in place', async () => {
      const tail = { ...step, id: 'tail', name: 'Tail' };
      const { getSteps } = await mountOptions({ steps: [folder, tail] });
      await openStep('folder');
      document.getElementById('btn-delete-step').click();
      await settleUi();
      expect(document.getElementById('confirm-message').textContent).toBe(
        'optionsConfirmDeleteFolderMessage:Work,1'
      );
      document.getElementById('confirm-cancel').click();
      await settleUi();
      expect(getSteps()).toEqual([folder, tail]);
      document.getElementById('btn-delete-step').click();
      document.getElementById('confirm-ok').click();
      await settleUi();
      expect(getSteps()).toEqual([nested, tail]);
      expect(document.getElementById('folder-editor').classList.contains('hidden')).toBe(true);
    });

    it('deletes an empty folder without confirmation', async () => {
      const { getSteps } = await mountOptions({ steps: [{ ...folder, children: [] }] });
      await openStep('folder');
      document.getElementById('btn-delete-step').click();
      await settleUi();
      expect(getSteps()).toEqual([]);
      expect(document.getElementById('confirm-overlay').classList.contains('hidden')).toBe(true);
    });

    it('collapses and expands a folder without editing or persisting it', async () => {
      const { messenger } = await mountOptions({ steps: [folder] });
      const collapse = () => document.querySelector('.folder-item[data-id="folder"] .collapse-btn');
      collapse().click();
      expect(collapse().classList.contains('collapsed')).toBe(true);
      expect(document.querySelector('.step-item[data-id="s1"]')).toBeNull();
      collapse().click();
      expect(document.querySelector('.step-item[data-id="s1"]')).not.toBeNull();
      expect(document.getElementById('editor-placeholder').classList.contains('hidden')).toBe(
        false
      );
      expect(
        messenger.runtime.sendMessage.mock.calls.some(
          ([message]) => message.type === 'SAVE_QUICK_STEPS'
        )
      ).toBe(false);
    });

    it('searches nested steps, preserves their ancestors and restores the full list when cleared', async () => {
      await mountOptions({ steps: [folder, { ...step, id: 'other', name: 'Other' }] });
      const search = document.getElementById('sidebar-search-input');
      const filter = (value) => {
        search.value = value;
        search.dispatchEvent(new Event('input'));
      };
      const ids = () =>
        [...document.querySelectorAll('.step-item')].map((element) => element.dataset.id);
      filter('ARCHIVE');
      expect(ids()).toEqual(['folder', 'nested', 's1']);
      filter('missing');
      expect(document.querySelector('.sidebar-search-empty').textContent).toBe('searchNoResults');
      expect(document.getElementById('sidebar-empty').classList.contains('hidden')).toBe(true);
      filter('');
      expect(ids()).toEqual(['folder', 'nested', 's1', 'other']);
      expect(document.querySelector('.sidebar-search-empty')).toBeNull();
    });
  });

  describe('icons and search settings', () => {
    it('selects a preset, normalizes a custom emoji and persists clearing the icon', async () => {
      const { getSteps } = await mountOptions({
        steps: [{ id: 's1', type: 'step', name: 'Step', actions: [{ type: 'flag' }] }]
      });
      await openStep('s1');
      document.querySelector('.icon-picker-option[data-icon="⭐"]').click();
      expect(document.querySelector('.step-item-icon').textContent).toBe('⭐');
      expect(document.getElementById('icon-picker-preview').textContent).toBe('⭐');
      const custom = document.getElementById('icon-picker-custom');
      custom.value = ' 👩🏽‍💻⭐ ';
      custom.dispatchEvent(new Event('change'));
      document.getElementById('btn-save').click();
      await settleUi();
      expect(getSteps()[0].icon).toBe('👩🏽‍💻');
      document.getElementById('icon-picker-none').click();
      expect(document.querySelector('.step-item-icon')).toBeNull();
      document.getElementById('btn-save').click();
      await settleUi();
      expect(getSteps()[0].icon).toBeNull();
    });

    it('persists search visibility and disables the threshold input when search is hidden', async () => {
      const { messenger } = await mountOptions();
      document.getElementById('btn-nav-settings').click();
      await settleUi();
      const enabled = document.getElementById('setting-show-search-bar');
      expect(enabled.checked).toBe(true);
      enabled.checked = false;
      enabled.dispatchEvent(new Event('change'));
      await settleUi();
      expect(document.getElementById('setting-search-bar-min-steps').disabled).toBe(true);
      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith({
        type: 'SAVE_SETTINGS',
        settings: { ...DEFAULT_SETTINGS, showSearchBar: false }
      });
      enabled.checked = true;
      enabled.dispatchEvent(new Event('change'));
      await settleUi();
      expect(document.getElementById('setting-search-bar-min-steps').disabled).toBe(false);
      expect(messenger.runtime.sendMessage).toHaveBeenLastCalledWith({
        type: 'SAVE_SETTINGS',
        settings: DEFAULT_SETTINGS
      });
    });

    it.each([
      ['0', 0],
      ['1000', 999],
      ['-1', 5],
      ['', 5]
    ])('normalizes and persists a search threshold of %s', async (input, expected) => {
      const { messenger } = await mountOptions();
      document.getElementById('btn-nav-settings').click();
      await settleUi();
      const threshold = document.getElementById('setting-search-bar-min-steps');
      threshold.value = input;
      threshold.dispatchEvent(new Event('change'));
      await settleUi();
      expect(threshold.value).toBe(String(expected));
      expect(messenger.runtime.sendMessage).toHaveBeenLastCalledWith({
        type: 'SAVE_SETTINGS',
        settings: { ...DEFAULT_SETTINGS, searchBarMinSteps: expected }
      });
    });
  });

  describe('import choices and failures', () => {
    const existing = { id: 's1', type: 'step', name: 'Existing', actions: [{ type: 'flag' }] };
    const imported = { id: 'old-import-id', name: 'Imported', actions: [{ type: 'archive' }] };

    async function importFile(value) {
      document.getElementById('btn-nav-settings').click();
      await settleUi();
      const input = document.getElementById('import-file-input');
      setInputFiles(
        input,
        new File([JSON.stringify(value)], 'steps.json', { type: 'application/json' })
      );
      input.dispatchEvent(new Event('change'));
      await settleUi();
    }

    it('leaves stored steps unchanged when import is cancelled', async () => {
      const { messenger, getSteps } = await mountOptions({ steps: [existing] });
      await importFile([imported]);
      document.getElementById('import-cancel').click();
      await settleUi();
      expect(getSteps()).toEqual([existing]);
      expect(
        messenger.runtime.sendMessage.mock.calls.some(
          ([message]) => message.type === 'SAVE_QUICK_STEPS'
        )
      ).toBe(false);
    });

    it('replaces existing steps and regenerates all imported ids', async () => {
      const { getSteps } = await mountOptions({ steps: [existing] });
      await importFile({
        steps: [
          {
            type: 'folder',
            id: 'old-folder-id',
            name: 'Imported folder',
            isFlattened: true,
            children: [imported]
          }
        ]
      });
      document.getElementById('import-replace').click();
      await settleUi();
      expect(getSteps()).toHaveLength(1);
      const folder = getSteps()[0];
      expect(folder).toMatchObject({
        type: 'folder',
        name: 'Imported folder',
        isFlattened: true,
        children: [{ name: 'Imported' }]
      });
      expect(folder.id).toMatch(/^qs_/);
      expect(folder.children[0].id).toMatch(/^qs_/);
      expect(folder.id).not.toBe(folder.children[0].id);
      expect(folder.id).not.toBe('old-folder-id');
      expect(folder.children[0].id).not.toBe('old-import-id');
    });

    it('normalizes imported properties, removes unsupported actions and retains valid folder destinations', async () => {
      const { getSteps } = await mountOptions();
      await importFile([
        null,
        'invalid',
        { name: 'No actions' },
        { name: 'Unknown', actions: [{ type: 'unknown' }] },
        {
          name: 123,
          color: 123,
          accountIds: [],
          icon: ' 👩🏽‍💻⭐ ',
          enabled: false,
          requireConfirmation: true,
          actions: [
            null,
            { type: 'unknown' },
            { type: 'copy', folder: { id: 'f1', name: 'Inbox', accountId: 'a1', unexpected: true } }
          ]
        }
      ]);
      expect(getSteps()).toHaveLength(1);
      expect(getSteps()[0]).toEqual({
        id: expect.stringMatching(/^qs_/),
        type: 'step',
        name: '',
        color: '#0078D4',
        accountIds: null,
        icon: '👩🏽‍💻',
        enabled: false,
        requireConfirmation: true,
        actions: [
          {
            type: 'copy',
            folder: { id: 'f1', name: 'Inbox', path: '', accountId: 'a1', accountName: '' }
          }
        ]
      });
    });

    it.each([
      [{}, 'notify-error'],
      [[], 'notify-info'],
      [[{ actions: [{ type: 'unknown' }] }], 'notify-info']
    ])('does not save an invalid or empty export: %j', async (value, notification) => {
      const { messenger, getSteps } = await mountOptions();
      await importFile(value);
      expect(getSteps()).toEqual([]);
      expect(document.getElementById('toast').className).toContain(notification);
      expect(
        messenger.runtime.sendMessage.mock.calls.some(
          ([message]) => message.type === 'SAVE_QUICK_STEPS'
        )
      ).toBe(false);
    });

    it.each(['save-step', 'save-settings', 'import'])(
      'reports a rejected persistence request for %s',
      async (operation) => {
        const fail = () => Promise.reject(new Error('disk full'));
        const { getSteps } = await mountOptions({
          steps: [existing],
          routerOverrides: { SAVE_QUICK_STEPS: fail, SAVE_SETTINGS: fail }
        });
        if (operation === 'save-step') {
          await openStep('s1');
          document.getElementById('btn-save').click();
        } else if (operation === 'save-settings') {
          document.getElementById('btn-nav-settings').click();
          await settleUi();
          document.getElementById('setting-auto-close-popup').dispatchEvent(new Event('change'));
        } else {
          await importFile([imported]);
          document.getElementById('import-merge').click();
        }
        await settleUi();
        expect(document.getElementById('toast').className).toContain('notify-error');
        expect(document.getElementById('toast').textContent).toBe(
          'optionsToastSaveError:disk full'
        );
        expect(getSteps()).toEqual([existing]);
      }
    );
  });

  describe('duplicate step', () => {
    const BASE = {
      id: 's1',
      type: 'step',
      name: 'Archive',
      color: '#4CAF50',
      enabled: true,
      requireConfirmation: true,
      actions: [{ type: 'archive' }, { type: 'mark_read' }]
    };

    it('the duplicate button is disabled when no step is open', async () => {
      await mountOptions({ steps: [BASE] });

      expect(document.getElementById('btn-duplicate-step').disabled).toBe(true);
    });

    it('the duplicate button is enabled once a step is open in the editor', async () => {
      await mountOptions({ steps: [BASE] });
      await openStep('s1');

      expect(document.getElementById('btn-duplicate-step').disabled).toBe(false);
    });

    it('creates a second step with a fresh id and the (Copy) suffix in its name', async () => {
      const { getSteps } = await mountOptions({ steps: [BASE] });
      await openStep('s1');

      document.getElementById('btn-duplicate-step').click();
      await settleUi();

      expect(getSteps()).toHaveLength(2);
      expect(getSteps()[1].id).not.toBe('s1');
      expect(getSteps()[1].id).toMatch(/^qs_/);
      expect(getSteps()[1].name).toBe('optionsDuplicateCopyName:Archive');
    });

    it('navigates to the duplicate and reflects its name in the editor', async () => {
      const { getSteps } = await mountOptions({ steps: [BASE] });
      await openStep('s1');

      document.getElementById('btn-duplicate-step').click();
      await settleUi();

      const dupId = getSteps()[1].id;
      expect(
        document.querySelector(`.step-item[data-id="${dupId}"]`).classList.contains('active')
      ).toBe(true);
      expect(document.getElementById('step-name').value).toBe('optionsDuplicateCopyName:Archive');
    });

    it('inherits all properties from the original', async () => {
      const { getSteps } = await mountOptions({ steps: [BASE] });
      await openStep('s1');

      document.getElementById('btn-duplicate-step').click();
      await settleUi();

      const dup = getSteps()[1];
      expect(dup.color).toBe('#4CAF50');
      expect(dup.enabled).toBe(true);
      expect(dup.requireConfirmation).toBe(true);
      expect(dup.actions).toEqual([{ type: 'archive' }, { type: 'mark_read' }]);
    });

    it('includes unsaved editor changes in both the saved original and the copy', async () => {
      const { getSteps } = await mountOptions({ steps: [BASE] });
      await openStep('s1');

      document.getElementById('step-name').value = 'Modified';
      document.getElementById('step-name').dispatchEvent(new window.Event('input'));

      document.getElementById('btn-duplicate-step').click();
      await settleUi();

      expect(getSteps()[0].name).toBe('Modified');
      expect(getSteps()[1].name).toBe('optionsDuplicateCopyName:Modified');
    });

    it('persists the updated steps list via sendMessage', async () => {
      const { messenger } = await mountOptions({ steps: [BASE] });
      await openStep('s1');

      document.getElementById('btn-duplicate-step').click();
      await settleUi();

      expect(messenger.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'SAVE_QUICK_STEPS', steps: expect.any(Array) })
      );
    });

    it('shows a success toast', async () => {
      await mountOptions({ steps: [BASE] });
      await openStep('s1');

      document.getElementById('btn-duplicate-step').click();
      await settleUi();

      expect(document.getElementById('toast').className).toContain('notify-success');
    });

    it('reflects both steps in the sidebar after duplication', async () => {
      await mountOptions({ steps: [BASE] });
      await openStep('s1');

      document.getElementById('btn-duplicate-step').click();
      await settleUi();

      expect(document.querySelectorAll('.step-item')).toHaveLength(2);
    });
  });
});
