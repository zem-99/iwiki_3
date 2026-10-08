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

test('closed desktop navigation does not intercept Tab or Escape', async () => {
  const dom = new Window({ url: 'http://localhost/student-work' });
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'SVGElement'] as const)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? dom : dom[name as keyof Window], configurable: true });
  const { createApp, h } = await import('vue');
  const { useOrganizationModal } = await import('./useOrganizationModal');
  const sidebar = document.createElement('aside');
  sidebar.innerHTML = '<button style="display:none">Close</button><a href="/first">First</a><a href="/last">Last</a>';
  const host = document.createElement('div');
  document.body.append(host, sidebar);
  let closes = 0;
  const app = createApp({ setup() {
    const modal = useOrganizationModal(() => false, { value: sidebar } as any, () => { closes++; });
    return () => h('div', { onKeydown: modal.handleKeydown });
  } });
  try {
    app.mount(host);
    const last = sidebar.querySelectorAll('a')[1] as HTMLElement;
    last.focus();
    // The handler is bound inside the actual Vue scope; dispatch through its mounted host.
    const event = new dom.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    host.firstElementChild!.dispatchEvent(event as unknown as Event);
    assert.equal(event.defaultPrevented, false);
    assert.equal(document.activeElement, last);
    const escape = new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    host.firstElementChild!.dispatchEvent(escape as unknown as Event);
    assert.equal(escape.defaultPrevented, false);
    assert.equal(closes, 0);
  } finally { app.unmount(); host.remove(); sidebar.remove(); }
});

test('open modals focus and wrap only controls visible through their ancestors', async () => {
  const dom = new Window({ url: 'http://localhost/student-work' });
  for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'SVGElement'] as const)
    Object.defineProperty(globalThis, name, { value: name === 'window' ? dom : dom[name as keyof Window], configurable: true });
  const { createApp, h, nextTick, ref } = await import('vue');
  const { useOrganizationModal } = await import('./useOrganizationModal');
  const sidebar = document.createElement('aside');
  sidebar.innerHTML = '<button style="display:none">Close</button><div hidden><button>Hidden child</button></div><a href="/first">First</a><a href="/last">Last</a><div style="visibility:hidden"><button>Invisible child</button></div><a href="/skip" tabindex="-1">Skip</a>';
  const host = document.createElement('div');
  const open = ref(false);
  document.body.append(host, sidebar);
  let keydown: (event: KeyboardEvent) => void;
  const app = createApp({ setup() {
    keydown = useOrganizationModal(() => open.value, { value: sidebar } as any, () => { open.value = false; }).handleKeydown;
    return () => h('div');
  } });
  try {
    app.mount(host);
    open.value = true;
    await nextTick(); await nextTick();
    const [first, last] = Array.from(sidebar.querySelectorAll('a'));
    assert.equal(document.activeElement, first);
    first.focus();
    keydown!(new dom.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }) as unknown as KeyboardEvent);
    assert.equal(document.activeElement, last);
    keydown!(new dom.KeyboardEvent('keydown', { key: 'Tab', cancelable: true }) as unknown as KeyboardEvent);
    assert.equal(document.activeElement, first);
  } finally { app.unmount(); host.remove(); sidebar.remove(); }
});
