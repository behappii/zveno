export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;
  readonly retryAfter?: number;
  readonly failed?: Array<{ name: string; message: string }>;

  constructor(
    status: number,
    code: string,
    message: string,
    details: {
      fields?: Record<string, string>;
      retryAfter?: number;
      failed?: Array<{ name: string; message: string }>;
    } = {},
  ) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.code = code;
    this.fields = details.fields;
    this.retryAfter = details.retryAfter;
    this.failed = details.failed;
  }
}

export type ApiClient = {
  get<T>(url: string): Promise<T>;
  post<T>(url: string, body?: unknown): Promise<T>;
  upload<T>(url: string, form: FormData, onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<T>;
  put<T>(url: string, body?: unknown): Promise<T>;
  patch<T>(url: string, body?: unknown): Promise<T>;
  delete<T = void>(url: string): Promise<T>;
};

type ErrorPayload = {
  failed?: Array<{ name: string; message: string }>;
  error?: { code?: string; message?: string; fields?: Record<string, string> };
};

export type XhrLike = {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: FormData): void;
  abort(): void;
  onabort: (() => void) | null;
  upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  status: number;
  responseText: string;
  getResponseHeader(name: string): string | null;
  withCredentials: boolean;
};

export function createApiClient(deps: {
  createXhr?: () => XhrLike;
  fetch: typeof fetch;
  getCsrfToken: () => string | null;
  onUnauthenticated: () => void;
}): ApiClient {
  async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    // Для формы Content-Type с границей выставляет сам браузер.
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    const csrfToken = deps.getCsrfToken();
    if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;

    let response: Response;
    try {
      response = await deps.fetch(url, {
        method,
        headers,
        credentials: 'same-origin',
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      });
    } catch {
      throw new ApiFailure(0, 'network', 'Нет связи с сервером. Проверьте соединение и повторите.');
    }

    if (response.status === 204) return undefined as T;
    const payload = await response.json().catch(() => null) as (T & ErrorPayload) | null;
    if (response.ok && payload !== null) return payload;

    const error = payload?.error;
    // 401 на входе — неверный пароль, а не потеря сессии.
    if (response.status === 401 && !url.startsWith('/api/auth/')) deps.onUnauthenticated();
    const retryAfter = Number(response.headers.get('retry-after'));
    throw new ApiFailure(
      response.status,
      error?.code ?? 'unknown',
      error?.message ?? 'Сервер ответил ошибкой. Повторите попытку.',
      {
        fields: error?.fields,
        failed: Array.isArray(payload?.failed) ? payload.failed : undefined,
        retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
      },
    );
  }

  // Загрузка одной формы с прогрессом по байтам: fetch прогресса отправки не даёт.
  function upload<T>(url: string, form: FormData, onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const xhr = (deps.createXhr ?? (() => new XMLHttpRequest() as unknown as XhrLike))();
      xhr.open('POST', url);
      xhr.withCredentials = true;
      xhr.setRequestHeader('Accept', 'application/json');
      const csrfToken = deps.getCsrfToken();
      if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) onProgress?.(Math.min(100, Math.floor((event.loaded / event.total) * 100)));
      };
      const aborted = () => new ApiFailure(0, 'aborted', 'Загрузка отменена.');
      if (signal?.aborted) { reject(aborted()); return; }
      xhr.onabort = () => reject(aborted());
      signal?.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.onerror = () => reject(new ApiFailure(0, 'network', 'Нет связи с сервером. Проверьте соединение и повторите.'));
      xhr.onload = () => {
        let payload: (T & ErrorPayload) | null = null;
        try { payload = JSON.parse(xhr.responseText) as T & ErrorPayload; } catch { payload = null; }
        if (xhr.status >= 200 && xhr.status < 300 && payload !== null) {
          onProgress?.(100);
          resolve(payload);
          return;
        }
        if (xhr.status === 401) deps.onUnauthenticated();
        const error = payload?.error;
        reject(new ApiFailure(
          xhr.status,
          error?.code ?? 'unknown',
          error?.message ?? 'Сервер ответил ошибкой. Повторите попытку.',
          { fields: error?.fields, failed: Array.isArray(payload?.failed) ? payload.failed : undefined },
        ));
      };
      xhr.send(form);
    });
  }

  return {
    upload,
    get: (url) => request('GET', url),
    post: (url, body) => request('POST', url, body),
    put: (url, body) => request('PUT', url, body),
    patch: (url, body) => request('PATCH', url, body),
    delete: (url) => request('DELETE', url),
  };
}
