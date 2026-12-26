import type { BuilderDocument } from '../../../packages/block-kit/src/document.ts';
import { ApiFailure } from '../../../packages/admin/src/lib/api.ts';

type PreviewInput = { document: BuilderDocument; title: string; slug?: string };
type PreviewState = { html?: string; error?: string; pending: boolean };

export function createPreviewRequester(
  render: (input: PreviewInput) => Promise<{ html: string }>,
  update: (state: PreviewState) => void,
) {
  let requestNumber = 0;
  return {
    async request(input: PreviewInput) {
      const current = ++requestNumber;
      update({ pending: true });
      try {
        const { html } = await render(input);
        if (current === requestNumber) update({ html, pending: false });
      } catch (cause) {
        if (current === requestNumber) {
          update({
            pending: false,
            error: cause instanceof ApiFailure ? cause.message : 'Не удалось обновить предпросмотр.',
          });
        }
      }
    },
    invalidate() {
      requestNumber++;
    },
  };
}
