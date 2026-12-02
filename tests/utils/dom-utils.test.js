// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { showModal } from '../../src/utils/modal.js';
import { createMessengerMock } from '../helpers/messenger-mock.js';
import {
  initializePage,
  resetDomTest,
  stubProperty,
  useDomTestLifecycle
} from '../helpers/dom-test.js';

useDomTestLifecycle();

describe('DOM test lifecycle', () => {
  it('initializes each mount once and removes document/window listeners, timers and stubs', async () => {
    const originalUrlMethod = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const oldHandler = vi.fn();
    const initialize = vi.fn(() => {
      document.addEventListener('click', oldHandler);
      window.addEventListener('mouseup', oldHandler);
      setTimeout(oldHandler, 50);
    });
    await initializePage(() => {
      document.addEventListener('DOMContentLoaded', initialize);
      return Promise.resolve();
    });
    expect(initialize).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(initialize).toHaveBeenCalledTimes(1);
    stubProperty(URL, 'createObjectURL', vi.fn());
    vi.stubGlobal('messenger', createMessengerMock());
    resetDomTest();
    expect(Object.getOwnPropertyDescriptor(URL, 'createObjectURL')).toEqual(originalUrlMethod);
    expect(globalThis.messenger).toBeUndefined();
    const nextInitialize = vi.fn();
    await initializePage(() => {
      document.addEventListener('DOMContentLoaded', nextInitialize);
      return Promise.resolve();
    });
    document.dispatchEvent(new Event('click'));
    window.dispatchEvent(new Event('mouseup'));
    await vi.advanceTimersByTimeAsync(100);
    expect(oldHandler).not.toHaveBeenCalled();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(nextInitialize).toHaveBeenCalledTimes(1);
  });
});

describe('getCachedElementById', () => {
  it('reuses found elements, while retrying a previously missing element', async () => {
    vi.resetModules();
    const { getCachedElementById } = await import('../../src/utils/dom-utils.js');
    const lookup = vi.spyOn(document, 'getElementById');
    expect(getCachedElementById('late')).toBeNull();
    document.body.innerHTML = '<div id="late"></div>';
    const element = getCachedElementById('late');
    expect(element).toBe(document.body.firstElementChild);
    expect(getCachedElementById('late')).toBe(element);
    expect(lookup).toHaveBeenCalledTimes(2);
  });
});

describe('showModal', () => {
  it('resolves the selected choice and removes old listeners before the modal is reused', async () => {
    document.body.innerHTML =
      '<div id="overlay" class="hidden"><p></p><button>Yes</button><button>No</button></div>';
    const overlay = document.getElementById('overlay');
    const [yes, no] = overlay.querySelectorAll('button');
    const abort = vi.spyOn(AbortController.prototype, 'abort');
    const options = {
      overlay,
      messageEl: overlay.querySelector('p'),
      choices: [
        [yes, 'yes'],
        [no, 'no']
      ]
    };
    const first = showModal({ ...options, message: '<b>Plain text</b>' });
    expect(overlay.classList.contains('hidden')).toBe(false);
    expect(options.messageEl.textContent).toBe('<b>Plain text</b>');
    expect(options.messageEl.children).toHaveLength(0);
    no.click();
    await expect(first).resolves.toBe('no');
    expect(overlay.classList.contains('hidden')).toBe(true);
    expect(abort).toHaveBeenCalledTimes(1);
    yes.click();
    expect(abort).toHaveBeenCalledTimes(1);
    const second = showModal({ ...options, message: 'Again' });
    yes.click();
    await expect(second).resolves.toBe('yes');
    expect(abort).toHaveBeenCalledTimes(2);
  });
});
