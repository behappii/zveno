import type { ModuleDefinition } from '@zveno/module-kit';
import { withBuilder } from './index.ts';

export function compose(owners: readonly ModuleDefinition[]) {
  return withBuilder(owners);
}

export default compose([])[0];
