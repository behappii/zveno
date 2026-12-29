import { createUpdateService } from '@zveno/extension-runtime';
import { assertExtensionActor, type ExtensionActor } from '@zveno/kernel/auth/extension-actor';
import {
  commitReleaseEffects, planReleaseChange, verifyPublished, type ChangeContext, type Prepared,
} from './extension-lifecycle.ts';
import { readOperatorCatalog, stageCandidate } from './operator-catalog.ts';

/** Constructed by the trusted operator with local paths, never by the web worker. */
export function createOperatorUpdates(ctx: ChangeContext, actor: ExtensionActor) {
  return createUpdateService<Prepared>({
    db: ctx.db, root: ctx.root, actor,
    authorize: assertExtensionActor,
    verifyPublished: (tx, op) => verifyPublished(ctx, tx, op),
    resolve: (tx, request) => planReleaseChange(ctx, request, tx),
    async stage({ request }) {
      if ('sha256' in request) {
        await stageCandidate(await readOperatorCatalog(ctx.dir), request.sha256, ctx.root);
      }
    },
    async beforePublish(tx, plan, op) {
      if (!op.backupRef) throw new Error('Missing update backup');
      await commitReleaseEffects(tx, plan, op.backupRef);
    },
  });
}
