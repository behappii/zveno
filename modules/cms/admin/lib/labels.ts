const labels: Record<string, string> = {
  draft: 'Черновик',
  published: 'Опубликовано',
};

export function statusLabel(status: string): string {
  return labels[status] ?? status;
}

export function statusTone(status: string): 'gray' | 'blue' {
  return status === 'published' ? 'blue' : 'gray';
}

export function blockTone(name: string): 'blue' | 'violet' | 'cyan' | 'gray' {
  if (name === 'hero') return 'blue';
  if (name === 'rich-text') return 'violet';
  if (name === 'image') return 'cyan';
  return 'gray';
}
