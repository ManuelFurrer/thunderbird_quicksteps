// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  createDragAndDropManager,
  setupFlatListDraggable
} from '../../src/utils/drag-drop-utils.js';
import { createDataTransfer, dispatchDrag } from '../helpers/drag-events.js';
import { settleUi, useDomTestLifecycle } from '../helpers/dom-test.js';

useDomTestLifecycle();

function element(id) {
  const node = document.createElement('div');
  node.dataset.id = id;
  vi.spyOn(node, 'getBoundingClientRect').mockReturnValue({ top: 100, height: 100 });
  document.body.appendChild(node);
  return node;
}

function setupTree() {
  const first = { id: 'first', type: 'step' };
  const child = { id: 'child', type: 'step' };
  const folder = { id: 'folder', type: 'folder', children: [child] };
  const last = { id: 'last', type: 'step' };
  const steps = [first, folder, last];
  const locate = (id, items = steps) => {
    for (const item of items) {
      if (item.id === id) return { item, items };
      const found = item.children && locate(id, item.children);
      if (found) return found;
    }
    return null;
  };
  const dependencies = {
    getSteps: () => steps,
    findItemInTree: vi.fn((_, id) => locate(id)?.item),
    removeFromTree: vi.fn((id) => {
      const found = locate(id);
      return found ? found.items.splice(found.items.indexOf(found.item), 1)[0] : null;
    }),
    renderSidebar: vi.fn(),
    persistSteps: vi.fn().mockResolvedValue(undefined)
  };
  const manager = createDragAndDropManager(dependencies);
  const nodes = Object.fromEntries(
    [first, folder, child, last].map((item) => {
      const node = element(item.id);
      manager.setupTreeDraggable(node, item.id, item.type);
      return [item.id, node];
    })
  );
  const transfer = createDataTransfer();
  return { steps, folder, child, nodes, transfer, manager, ...dependencies };
}

describe('tree drag and drop', () => {
  it.each([
    [110, ['last', 'first', 'folder']],
    [190, ['first', 'last', 'folder']]
  ])('moves a root item at y=%i and persists the new order', async (clientY, ids) => {
    const test = setupTree();
    dispatchDrag(test.nodes.last, 'dragstart', test.transfer);
    expect(test.transfer.getData('application/x-quicksteps-item')).toBe('last');
    expect(test.transfer.effectAllowed).toBe('move');
    dispatchDrag(test.nodes.first, 'drop', test.transfer, clientY);
    await settleUi();
    expect(test.steps.map((item) => item.id)).toEqual(ids);
    expect(test.renderSidebar).toHaveBeenCalledTimes(1);
    expect(test.persistSteps).toHaveBeenCalledTimes(1);
  });

  it('moves an item into a folder and moves a nested item back to the root', async () => {
    const test = setupTree();
    dispatchDrag(test.nodes.first, 'dragstart', test.transfer);
    dispatchDrag(test.nodes.folder, 'drop', test.transfer);
    await settleUi();
    expect(test.steps.map((item) => item.id)).toEqual(['folder', 'last']);
    expect(test.folder.children.map((item) => item.id)).toEqual(['child', 'first']);
    dispatchDrag(test.nodes.child, 'dragstart', test.transfer);
    dispatchDrag(test.nodes.last, 'drop', test.transfer, 190);
    await settleUi();
    expect(test.steps.map((item) => item.id)).toEqual(['folder', 'last', 'child']);
    expect(test.folder.children.map((item) => item.id)).toEqual(['first']);
    expect(test.persistSteps).toHaveBeenCalledTimes(2);
  });

  it('treats the bottom of an expanded folder as an inside drop', async () => {
    const test = setupTree();
    const expanded = element('folder');
    test.manager.setupTreeDraggable(expanded, 'folder', 'folder', true);
    dispatchDrag(test.nodes.first, 'dragstart', test.transfer);
    dispatchDrag(expanded, 'drop', test.transfer, 195);
    await settleUi();
    expect(test.folder.children.map((item) => item.id)).toEqual(['child', 'first']);
  });

  it.each(['folder', 'child'])(
    'rejects moving a folder into itself or its descendant: %s',
    async (target) => {
      const test = setupTree();
      const original = structuredClone(test.steps);
      dispatchDrag(test.nodes.folder, 'dragstart', test.transfer);
      dispatchDrag(test.nodes[target], 'dragover', test.transfer);
      dispatchDrag(test.nodes[target], 'drop', test.transfer);
      await settleUi();
      expect(test.steps).toEqual(original);
      expect(test.removeFromTree).not.toHaveBeenCalled();
      expect(test.persistSteps).not.toHaveBeenCalled();
      expect(test.nodes[target].classList.contains('drag-over-inside')).toBe(false);
    }
  );

  it('ignores external drags, missing payloads and items that have disappeared', async () => {
    const test = setupTree();
    test.transfer.setData('application/x-quicksteps-item', 'external');
    dispatchDrag(test.nodes.folder, 'drop', test.transfer);
    expect(test.removeFromTree).not.toHaveBeenCalled();
    dispatchDrag(test.nodes.first, 'dragstart', test.transfer);
    dispatchDrag(test.nodes.folder, 'drop', createDataTransfer());
    expect(test.removeFromTree).not.toHaveBeenCalled();
    test.removeFromTree.mockReturnValue(null);
    dispatchDrag(test.nodes.folder, 'drop', test.transfer);
    await settleUi();
    expect(test.renderSidebar).not.toHaveBeenCalled();
    expect(test.persistSteps).not.toHaveBeenCalled();
  });

  it('updates drag highlights, keeps them for internal moves and clears all highlights on dragend', () => {
    const test = setupTree();
    dispatchDrag(test.nodes.first, 'dragstart', test.transfer);
    expect(test.nodes.first.classList.contains('dragging')).toBe(true);
    dispatchDrag(test.nodes.folder, 'dragover', test.transfer, 110);
    expect(test.nodes.folder.classList.contains('drag-over-top')).toBe(true);
    dispatchDrag(test.nodes.folder, 'dragover', test.transfer, 190);
    expect(test.nodes.folder.classList.contains('drag-over-top')).toBe(false);
    expect(test.nodes.folder.classList.contains('drag-over-bottom')).toBe(true);
    const inner = document.createElement('span');
    test.nodes.folder.appendChild(inner);
    dispatchDrag(test.nodes.folder, 'dragleave', test.transfer, 150, inner);
    expect(test.nodes.folder.classList.contains('drag-over-bottom')).toBe(true);
    dispatchDrag(test.nodes.folder, 'dragleave', test.transfer);
    expect(test.nodes.folder.classList.contains('drag-over-bottom')).toBe(false);
    dispatchDrag(test.nodes.folder, 'dragover', test.transfer);
    dispatchDrag(test.nodes.first, 'dragend', test.transfer);
    expect(
      document.querySelector('.dragging, .drag-over-top, .drag-over-bottom, .drag-over-inside')
    ).toBeNull();
    dispatchDrag(test.nodes.folder, 'drop', test.transfer);
    expect(test.removeFromTree).not.toHaveBeenCalled();
  });

  it('appends to a folder child drop zone and prevents a self-drop', async () => {
    const test = setupTree();
    const zone = element('children');
    test.manager.setupFolderChildrenDropZone(zone, 'folder');
    dispatchDrag(test.nodes.first, 'dragstart', test.transfer);
    dispatchDrag(zone, 'dragover', test.transfer);
    expect(zone.classList.contains('drag-over-inside')).toBe(true);
    dispatchDrag(zone, 'drop', test.transfer);
    await settleUi();
    expect(test.folder.children.map((item) => item.id)).toEqual(['child', 'first']);
    expect(zone.classList.contains('drag-over-inside')).toBe(false);
    expect(test.persistSteps).toHaveBeenCalledTimes(1);
    dispatchDrag(test.nodes.folder, 'dragstart', test.transfer);
    dispatchDrag(zone, 'drop', test.transfer);
    await settleUi();
    expect(test.persistSteps).toHaveBeenCalledTimes(1);
  });
});

describe('flat list drag and drop', () => {
  it.each([
    [110, false],
    [190, true]
  ])('reports the payload and drop side at y=%i', async (clientY, below) => {
    const source = element('source');
    const target = element('target');
    const onDrop = vi.fn().mockResolvedValue(undefined);
    setupFlatListDraggable({ element: source, dragType: 'action', dragValue: 0, onDrop });
    setupFlatListDraggable({ element: target, dragType: 'action', dragValue: 1, onDrop });
    const transfer = createDataTransfer();
    dispatchDrag(source, 'dragstart', transfer);
    dispatchDrag(target, 'dragover', transfer, clientY);
    expect(target.classList.contains(below ? 'drag-over-bottom' : 'drag-over-top')).toBe(true);
    dispatchDrag(target, 'drop', transfer, clientY);
    await settleUi();
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('0', below);
    expect(target.className).toBe('');
    dispatchDrag(source, 'dragend', transfer);
    expect(source.classList.contains('dragging')).toBe(false);
  });

  it('ignores missing payloads and does not highlight the dragged row itself', () => {
    const node = element('row');
    const onDrop = vi.fn();
    setupFlatListDraggable({ element: node, dragValue: 1, onDrop });
    dispatchDrag(node, 'drop', createDataTransfer());
    expect(onDrop).not.toHaveBeenCalled();
    const transfer = createDataTransfer();
    dispatchDrag(node, 'dragstart', transfer);
    dispatchDrag(node, 'dragover', transfer);
    expect(node.className).toBe('dragging');
  });

  it('enables dragging only through the handle, and disables it after mouseup or dragend', () => {
    const node = element('row');
    const handle = document.createElement('button');
    node.appendChild(handle);
    setupFlatListDraggable({ element: node, dragHandle: handle, dragValue: 1, onDrop: vi.fn() });
    expect(node.draggable).toBe(false);
    handle.dispatchEvent(new MouseEvent('mousedown'));
    expect(node.draggable).toBe(true);
    window.dispatchEvent(new MouseEvent('mouseup'));
    expect(node.draggable).toBe(false);
    handle.dispatchEvent(new MouseEvent('mousedown'));
    const transfer = createDataTransfer();
    dispatchDrag(node, 'dragstart', transfer);
    window.dispatchEvent(new MouseEvent('mouseup'));
    expect(node.draggable).toBe(true);
    dispatchDrag(node, 'dragend', transfer);
    expect(node.draggable).toBe(false);
  });
});
