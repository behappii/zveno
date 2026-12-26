const blockType = 'application/x-zveno-block-type';
const blockId = 'application/x-zveno-block-id';

export type DraggedBlock = { type: string } | { id: string };
export type DropPlacement = 'before' | 'inside' | 'after';

export function dropPlacement(event: DragEvent, element: HTMLElement, container: boolean): DropPlacement {
  const { top, height } = element.getBoundingClientRect();
  const relative = (event.clientY - top) / height;
  if (container && relative >= 0.25 && relative <= 0.75) return 'inside';
  return relative > 0.5 ? 'after' : 'before';
}

export function startDrag(event: DragEvent, block: DraggedBlock) {
  const { dataTransfer } = event;
  if (!dataTransfer) return;
  if ('id' in block) {
    dataTransfer.effectAllowed = 'move';
    dataTransfer.setData(blockId, block.id);
  } else {
    dataTransfer.effectAllowed = 'copy';
    dataTransfer.setData(blockType, block.type);
  }
}

export function acceptsDrag(event: DragEvent): boolean {
  const { dataTransfer } = event;
  if (!dataTransfer) return false;
  const type = dataTransfer.types.includes(blockType);
  if (!type && !dataTransfer.types.includes(blockId)) return false;
  event.preventDefault();
  dataTransfer.dropEffect = type ? 'copy' : 'move';
  return true;
}

export function droppedBlock(event: DragEvent): DraggedBlock | undefined {
  if (!acceptsDrag(event)) return;
  const id = event.dataTransfer?.getData(blockId);
  if (id) return { id };
  const type = event.dataTransfer?.getData(blockType);
  if (type) return { type };
}
