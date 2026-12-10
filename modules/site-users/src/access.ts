export type RecordRole = 'owner' | 'editor' | 'viewer';
export type RecordAction = 'read' | 'write' | 'share';

export function allowsRecordAction(role: RecordRole | null, action: RecordAction): boolean {
  switch (action) {
    case 'read':
      return role === 'owner' || role === 'editor' || role === 'viewer';
    case 'write':
      return role === 'owner' || role === 'editor';
    case 'share':
      return role === 'owner';
  }
}
