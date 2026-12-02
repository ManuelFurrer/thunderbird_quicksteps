export function createDataTransfer() {
  const values = new Map();
  return {
    effectAllowed: '',
    setData: (type, value) => values.set(type, value),
    getData: (type) => values.get(type) || ''
  };
}

export function dispatchDrag(element, type, dataTransfer, clientY = 150, relatedTarget = null) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    dataTransfer: { value: dataTransfer },
    clientY: { value: clientY },
    relatedTarget: { value: relatedTarget }
  });
  element.dispatchEvent(event);
  return event;
}
