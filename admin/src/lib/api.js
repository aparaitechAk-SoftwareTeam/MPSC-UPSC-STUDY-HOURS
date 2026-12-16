export function getAdminApiBase() {
  const configured = import.meta.env?.VITE_API_URL;
  if (configured && String(configured).trim()) {
    return String(configured).trim().replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://localhost:4000/api';
    }
    return `http://${host}:4000/api`;
  }
  return 'http://localhost:4000/api';
}

export async function parseApiResponse(res) {
  const text = await res.text();
  if (!text || !text.trim()) return {};
  const trimmed = text.trim();
  if (trimmed.startsWith('<') || trimmed.startsWith('<!DOCTYPE')) {
    return {
      error: `Server returned unexpected HTML response (${res.status}).`,
    };
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return {
      error: `Invalid response format (${res.status}).`,
    };
  }
}

export function formatSafeDateTime(dateInput) {
  if (!dateInput) return 'N/A';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
