import { hydrate, type Component } from 'svelte';

const initialized = new WeakSet<Element>();

export function hydrateIsland(name: string, component: Component) {
  for (const wrapper of document.querySelectorAll('[data-zveno-island]')) {
    if (wrapper.getAttribute('data-zveno-island') !== name || wrapper.children.length !== 2) continue;

    const target = wrapper.children[0];
    const data = wrapper.children[1];
    if (!(target instanceof HTMLDivElement) || !target.hasAttribute('data-zveno-island-target')
      || !(data instanceof HTMLScriptElement) || data.type !== 'application/json'
      || !data.hasAttribute('data-zveno-island-props') || initialized.has(target)) continue;

    initialized.add(target);
    try {
      const props: unknown = JSON.parse(data.textContent ?? '');
      if (props === null || typeof props !== 'object' || Array.isArray(props)) continue;
      hydrate(component, { target, props, recover: false });
    } catch (error) {
      console.error(`Could not hydrate island ${name}`, error);
    }
  }
}
