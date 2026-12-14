const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export const WS_BASE = (import.meta.env.VITE_WS_URL || window.location.origin).replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { token?: string } = {}
): Promise<T> {
  const { token, headers, ...rest } = options;
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
  });

  if (!res.ok) {
    let errData: { error?: string; message?: string } = {};
    try {
      errData = await res.json();
    } catch {
      // ignore non-json error
    }
    throw new ApiError(
      res.status,
      errData.error || 'REQUEST_FAILED',
      errData.message || errData.error || `HTTP ${res.status}`
    );
  }

  return res.json() as Promise<T>;
}

export function getExportUrl(quizId: string, format: 'csv' | 'json' = 'csv'): string {
  return `${API_BASE}/api/admin/quizzes/${quizId}/export?format=${format}`;
}
