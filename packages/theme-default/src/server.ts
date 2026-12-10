import { render as renderSvelte } from 'svelte/server';
import type { TemplateProps, ThemeRenderer } from '../../theme-kit/src/index.ts';
import { templateComponents, templateSources } from 'virtual:zveno-registry';
import Theme from './Theme.svelte';

export { templateSources };

export const render: ThemeRenderer = (template, props) => {
  const templateKey = template.includes('/') ? template : `cms/${template}`;
  if (!Object.hasOwn(templateComponents, templateKey)) {
    throw new Error(`Unknown template: ${templateKey}`);
  }
  const result = renderSvelte(Theme, {
    props: {
      template: templateKey,
      props: props as TemplateProps,
    },
  });
  return {
    head: result.head,
    body: result.body,
  };
};
