export const contactTokenLifetimeMs = 30 * 60 * 1000;

export type FormSubmissionInput = {
  formKey: 'contact'; locale: string; name: string; email: string; message: string; nonceHash: string;
};
export interface FormSubmissionStore {
  insertOnce(input: FormSubmissionInput): Promise<{ id: number }>;
}
export type ContactConsent = Readonly<Record<string, { text: string; privacyUrl: string }>>;
export type FormValues = Pick<FormSubmissionInput, 'name' | 'email' | 'message'>;
export type FormErrors = Partial<Record<keyof FormValues, string>>;
export class FormValidationError extends Error {
  readonly fields: FormErrors;
  constructor(fields: FormErrors) { super('Invalid contact fields'); this.fields = fields; }
}

export type SubmissionStatus = 'new' | 'read';
export type SubmissionListItem = {
  id: number;
  formKey: string;
  locale: string;
  name: string;
  status: SubmissionStatus;
  createdAt: string;
};
export type SubmissionDetail = SubmissionListItem & Pick<FormValues, 'email' | 'message'>;
export type SubmissionQuery = {
  page: number;
  perPage: 20;
  formKey?: 'contact';
  locale?: string;
  status?: SubmissionStatus;
};
export type SubmissionList = { items: SubmissionListItem[]; total: number; page: number; perPage: 20 };

export interface SubmissionAdminStore {
  list(query: SubmissionQuery): Promise<Pick<SubmissionList, 'items' | 'total'>>;
  get(id: number): Promise<SubmissionDetail | null>;
  markRead(id: number): Promise<SubmissionDetail | null>;
  remove(id: number): Promise<boolean>;
}
