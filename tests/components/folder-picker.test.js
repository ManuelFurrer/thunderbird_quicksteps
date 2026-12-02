// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFolderPicker, closeOpenFolderPickers } from '../../src/components/folder-picker.js';
import { createMessengerMock } from '../helpers/messenger-mock.js';
import { stubProperty, useDomTestLifecycle } from '../helpers/dom-test.js';

useDomTestLifecycle();
beforeEach(() => {
  vi.stubGlobal('messenger', createMessengerMock());
  stubProperty(HTMLElement.prototype, 'scrollIntoView', vi.fn());
});

const folders = {
  Work: [
    { id: 'inbox', name: 'Inbox', path: '/Inbox', accountName: 'Work' },
    { id: 'archive', name: 'Archive', path: '/Projects/Archive', accountName: 'Work' }
  ],
  Personal: [{ id: 'personal', name: 'Inbox', path: '/Inbox', accountName: 'Personal' }]
};

function mount({ action = {}, foldersByAccount = folders } = {}) {
  const onSelect = vi.fn();
  const picker = buildFolderPicker({ action, foldersByAccount, onSelect });
  document.body.appendChild(picker);
  const search = picker.querySelector('input');
  const open = () => {
    picker.open = true;
    picker.dispatchEvent(new Event('toggle'));
  };
  const filter = (value) => {
    search.value = value;
    search.dispatchEvent(new Event('input'));
  };
  return { picker, onSelect, search, open, filter };
}

describe('folder picker', () => {
  it('builds the folder list lazily, groups accounts, indents nested folders and highlights the current selection', () => {
    const { picker, open } = mount({ action: { folder: folders.Work[1] } });
    expect(picker.querySelectorAll('.folder-picker-option')).toHaveLength(0);
    expect(picker.querySelector('.folder-picker-label').textContent).toBe('Work › Archive');
    open();
    expect(
      [...picker.querySelectorAll('.folder-picker-group-label')].map(
        (element) => element.textContent
      )
    ).toEqual(['Work', 'Personal']);
    const options = picker.querySelectorAll('.folder-picker-option');
    expect(options).toHaveLength(3);
    expect(options[0].style.paddingLeft).toBe('8px');
    expect(options[1].style.paddingLeft).toBe('20px');
    expect(options[1].title).toBe('Work/Projects/Archive');
    expect(options[1].classList.contains('selected')).toBe(true);
    expect(options[1].scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    open();
    expect(picker.querySelectorAll('.folder-picker-option')).toHaveLength(3);
  });

  it('shows a placeholder until selection, updates the label and reports the folder id once', () => {
    const { picker, open, onSelect } = mount();
    const label = picker.querySelector('.folder-picker-label');
    expect(label.classList.contains('placeholder')).toBe(true);
    open();
    picker.querySelectorAll('.folder-picker-option')[1].click();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('archive');
    expect(label.textContent).toBe('Work › Archive');
    expect(label.classList.contains('placeholder')).toBe(false);
    expect(picker.open).toBe(false);
    expect(picker.querySelectorAll('.selected')).toHaveLength(1);
  });

  it.each([
    [10, false],
    [11, true]
  ])('shows and focuses search for %i folders: %s', (count, visible) => {
    const { picker, search, open } = mount({
      foldersByAccount: {
        Work: Array.from({ length: count }, (_, index) => ({
          id: String(index),
          name: `Folder ${index}`
        }))
      }
    });
    expect(search.classList.contains('hidden')).toBe(!visible);
    open();
    if (visible) expect(document.activeElement).toBe(search);
    expect(picker.querySelectorAll('.folder-picker-option')).toHaveLength(count);
  });

  it('matches every search token without case, hides unmatched accounts and resets filtering when reopened', () => {
    const { picker, open, filter, search } = mount();
    open();
    filter('  WORK   archive ');
    expect(
      [...picker.querySelectorAll('.folder-picker-option:not(.hidden)')].map(
        (element) => element.textContent
      )
    ).toEqual(['Archive']);
    expect(picker.querySelectorAll('.folder-picker-group:not(.hidden)')).toHaveLength(1);
    filter('missing');
    expect(picker.querySelector('.folder-picker-empty').classList.contains('hidden')).toBe(false);
    picker.open = false;
    open();
    expect(search.value).toBe('');
    expect(picker.querySelectorAll('.folder-picker-option:not(.hidden)')).toHaveLength(3);
    expect(picker.querySelector('.folder-picker-empty').classList.contains('hidden')).toBe(true);
  });

  it('selects the first visible result with Enter and does nothing when there are no matches', () => {
    const { picker, open, filter, search, onSelect } = mount();
    open();
    filter('missing');
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();
    filter('personal');
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('personal');
    expect(picker.open).toBe(false);
  });

  it('wraps arrow navigation across visible entries and restores summary focus on Escape', () => {
    const { picker, open, filter, search } = mount();
    open();
    filter('work');
    search.focus();
    const options = picker.querySelectorAll('.folder-picker-option');
    const key = (value) =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
      );
    key('ArrowUp');
    expect(document.activeElement).toBe(options[1]);
    key('ArrowDown');
    expect(document.activeElement).toBe(options[0]);
    key('ArrowDown');
    expect(document.activeElement).toBe(options[1]);
    key('Escape');
    expect(picker.open).toBe(false);
    expect(document.activeElement).toBe(picker.querySelector('summary'));
  });

  it('closes only pickers outside the click target', () => {
    const first = mount();
    const second = mount();
    first.open();
    second.open();
    closeOpenFolderPickers(first.picker.querySelector('summary'));
    expect(first.picker.open).toBe(true);
    expect(second.picker.open).toBe(false);
    closeOpenFolderPickers(document.body);
    expect(first.picker.open).toBe(false);
  });

  it('handles an empty folder list and keyboard navigation with no results', () => {
    const { picker, open, onSelect } = mount({ foldersByAccount: {} });
    open();
    picker.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(picker.querySelector('.folder-picker-empty').classList.contains('hidden')).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
