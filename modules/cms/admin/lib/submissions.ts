import { api } from '../../../../packages/admin/src/kit/index.ts';
import type { SubmissionDetail, SubmissionList, SubmissionStatus } from '../../src/forms/types.ts';

export const submissionsPath = '/admin/cms/submissions';
const endpoint = '/api/cms/submissions';
export const statusLabel: Record<SubmissionStatus, string> = { new: 'Новое', read: 'Прочитано' };
export const formLabel = (key: string) => key === 'contact' ? 'Контактная форма' : key;
export const listSubmissions = (search: string) => api.get<SubmissionList>(endpoint + search);
export const getSubmission = (id: string) => api.get<SubmissionDetail>(`${endpoint}/${encodeURIComponent(id)}`);
export const readSubmission = (id: string) => api.patch<SubmissionDetail>(`${endpoint}/${encodeURIComponent(id)}`, { status: 'read' });
export const removeSubmission = (id: string) => api.delete(`${endpoint}/${encodeURIComponent(id)}`);
