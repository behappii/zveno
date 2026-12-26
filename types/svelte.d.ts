declare module '*.svelte' {
  import type { Component } from 'svelte';
  const component: Component<any>;
  export default component;
}

declare module 'virtual:zveno-registry' {
  import type { Component } from 'svelte';
  import type { BuilderBlockProps, TemplateProps } from '../packages/theme-kit/src/index.ts';
  export const templateComponents: Record<string, Component<{ props: TemplateProps }>>;
  export const blockComponents: Record<string, Component<{
    props: Record<string, unknown>;
    locale: string;
    assetBase: string;
  }>>;
  export const builderComponents: Record<string, Component<BuilderBlockProps>>;
  export const templateSources: Record<string, 'theme' | 'module'>;
}

declare module 'virtual:zveno-admin' {
  import type { Component } from 'svelte';
  export const menuGroups: ReadonlyArray<{
    module: string;
    label: string;
    items: ReadonlyArray<{ label: string; href: string; permission: string | null }>;
  }>;
  export const pages: ReadonlyArray<{
    pattern: string;
    standalone?: boolean;
    component: Component<{ params: Record<string, string> }>;
  }>;
}

declare module '*.svg' {
  const url: string;
  export default url;
}
