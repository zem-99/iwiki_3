import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';

test('organization modals move focus inward, contain tab and restore the trigger', async () => {
  const dom = new Window({ url: 'http://localhost/student-work' });
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'SVGElement'] as const)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? dom : dom[name as keyof Window], configurable: true });
  const { createApp, h, nextTick, ref } = await import('vue');
  const { useOrganizationModal } = await import('./useOrganizationModal');
  const open = ref(false);
  let closeCount = 0;
  let modalKeydown: (event: KeyboardEvent) => void;
  const container = document.createElement('div');
  container.innerHTML = '<button type="button">Close</button>';
  container.tabIndex = -1;
  const app = createApp({ setup() {
    const modal = useOrganizationModal(() => open.value, { value: container } as any, () => { closeCount++; open.value = false; });
    modalKeydown = modal.handleKeydown;
    return () => h('div', { onKeydown: modal.handleKeydown });
  } });
  const host = document.createElement('div');
  document.body.append(host);
  const trigger = document.createElement('button');
  trigger.textContent = 'Enlarge';
  document.body.append(container);
  try {
    app.mount(host);
    document.body.append(trigger);
    trigger.focus();
    assert.equal(document.activeElement, trigger);
    open.value = true;
    await nextTick();
    await nextTick();
    assert.equal(document.activeElement, container.querySelector('button'));

    modalKeydown!(new dom.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }) as unknown as KeyboardEvent);
    assert.equal(document.activeElement, container.querySelector('button'));
    for (const element of Array.from(document.body.children)) {
      if (element === container) continue;
      assert.equal((element as HTMLElement).inert, true);
    }

    modalKeydown!(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }) as unknown as KeyboardEvent);
    await nextTick();
    await nextTick();
    assert.equal(closeCount, 1);
    assert.equal(open.value, false);
    assert.equal(document.activeElement, trigger);
    for (const element of Array.from(document.body.children)) assert.equal((element as HTMLElement).inert, false);
  }
  finally {
    app.unmount();
    host.remove();
    trigger.remove();
    container.remove();
  }
});
