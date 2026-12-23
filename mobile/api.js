import { Platform, NativeModules } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

let customApiBase = null;
let cachedApiBase = null;

export const PRODUCTION_CLOUD_API = 'https://mpsc-upsc-study-hours.onrender.com/api';

const isDevRuntime = typeof __DEV__ !== 'undefined'
  ? Boolean(__DEV__)
  : process.env.NODE_ENV !== 'production';

const isProductionRuntime = !isDevRuntime;
const isProductionNative = Platform.OS !== 'web' && !isDevRuntime;

export const normalizeApiBase = (url) => {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
};

const isLocalOrLanUrl = (url) =>
  /^http:\/\/(localhost|127\.0\.0\.1|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/i.test(String(url || '').trim());

const getConfiguredEnvApi = () => {
  const raw = process.env.EXPO_PUBLIC_API_URL;
  if (raw && typeof raw === 'string' && raw.trim()) {
    return normalizeApiBase(raw);
  }
  return '';
};

const getConfiguredLocalFallbackApi = () => {
  const raw = process.env.EXPO_PUBLIC_LOCAL_FALLBACK_API;
  if (raw && typeof raw === 'string' && raw.trim()) {
    return normalizeApiBase(raw);
  }
  return '';
};

// Immediately restore saved server URL from local storage (ignore local LAN/loopback overrides in production APK)
AsyncStorage.getItem('@abhyas_custom_api_base').then((saved) => {
  if (saved && saved.trim()) {
    const normalized = normalizeApiBase(saved);
    if (isProductionRuntime && isLocalOrLanUrl(normalized)) {
      return;
    }
    customApiBase = normalized;
    cachedApiBase = normalized;
  }
}).catch(() => {});

export const setCustomApiBase = async (url) => {
  if (url && url.trim()) {
    const normalized = normalizeApiBase(url);
    if (isProductionRuntime && isLocalOrLanUrl(normalized)) {
      return;
    }
    customApiBase = normalized;
    cachedApiBase = normalized;
    try {
      await AsyncStorage.setItem('@abhyas_custom_api_base', customApiBase);
    } catch {}
  } else {
    customApiBase = null;
    cachedApiBase = null;
    try {
      await AsyncStorage.removeItem('@abhyas_custom_api_base');
    } catch {}
  }
};

export const getCustomApiBase = () => customApiBase;

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('online', () => {
    cachedApiBase = null;
  });
  window.addEventListener('offline', () => {
    cachedApiBase = null;
  });
}

/**
 * Returns candidate API endpoints based on the active runtime environment.
 * Production native APK builds strictly use HTTPS production endpoints without localhost or LAN IPs.
 * Local development builds keep LAN/Metro/emulator discovery isolated from production.
 */
export const getCandidateApiUrls = () => {
  const candidates = [];
  const envApi = getConfiguredEnvApi();
  const localFallbackApi = getConfiguredLocalFallbackApi();

  if (isProductionRuntime) {
    if (isProductionNative && localFallbackApi) {
      candidates.push(localFallbackApi);
    }
    if (customApiBase && !isLocalOrLanUrl(customApiBase)) {
      candidates.push(customApiBase);
    }
    if (envApi && !isLocalOrLanUrl(envApi)) {
      candidates.push(envApi);
    }
    candidates.push(PRODUCTION_CLOUD_API);
    return Array.from(new Set(candidates.filter(Boolean)));
  }

  // Web browser in development mode: never probe LAN/hotspot IPs or silently fall back to cloud on localhost
  if (Platform.OS === 'web') {
    const host = typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : 'localhost';
    const isHostedWeb = host !== 'localhost' && host !== '127.0.0.1' && !/^(10\.|192\.168\.|172\.)/.test(host);
    if (isHostedWeb || (typeof window !== 'undefined' && window.location?.protocol === 'https:')) {
      if (customApiBase && !isLocalOrLanUrl(customApiBase)) candidates.push(customApiBase);
      if (envApi && !isLocalOrLanUrl(envApi)) candidates.push(envApi);
      candidates.push(PRODUCTION_CLOUD_API);
      return Array.from(new Set(candidates.filter(Boolean)));
    }
    if (customApiBase && isLocalOrLanUrl(customApiBase)) candidates.push(customApiBase);
    candidates.push(`http://${host}:4000/api`);
    if (envApi && isLocalOrLanUrl(envApi)) candidates.push(envApi);
    return Array.from(new Set(candidates.filter(Boolean)));
  }

  // Development native / local web configuration
  if (customApiBase) {
    candidates.push(customApiBase);
  }
  if (envApi) {
    candidates.push(envApi);
  }

  // Metro Bundler dynamic host (Expo Go on physical mobile devices / emulators)
  const scriptURL = NativeModules?.SourceCode?.scriptURL;
  if (scriptURL) {
    const metroHost = scriptURL.split('://')[1]?.split('/')[0]?.split(':')[0];
    if (metroHost && metroHost !== 'localhost' && metroHost !== '127.0.0.1') {
      candidates.push(`http://${metroHost}:4000/api`);
    }
  }

  // Local development fallbacks (dev only)
  candidates.push('http://192.168.1.27:4000/api');
  candidates.push('http://192.168.1.5:4000/api');
  candidates.push('http://192.168.137.1:4000/api');
  candidates.push('http://192.168.43.1:4000/api');
  candidates.push('http://172.20.10.1:4000/api');

  if (Platform.OS === 'android') {
    candidates.push('http://10.0.2.2:4000/api');
  }

  candidates.push('http://localhost:4000/api');
  candidates.push('http://127.0.0.1:4000/api');
  candidates.push(PRODUCTION_CLOUD_API);

  return Array.from(new Set(candidates.filter(Boolean)));
};

/**
 * Returns the currently active working API base URL.
 */
export const getApiBase = () => {
  const envApi = getConfiguredEnvApi();
  const localFallbackApi = getConfiguredLocalFallbackApi();

  if (isProductionRuntime) {
    if (cachedApiBase && (!isLocalOrLanUrl(cachedApiBase) || (isProductionNative && cachedApiBase === localFallbackApi))) {
      return cachedApiBase;
    }
    if (isProductionNative && localFallbackApi) return localFallbackApi;
    if (customApiBase && !isLocalOrLanUrl(customApiBase)) return customApiBase;
    if (envApi && !isLocalOrLanUrl(envApi)) return envApi;
    return PRODUCTION_CLOUD_API;
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
    const currentHost = window.location.hostname;
    if (currentHost === 'localhost' || currentHost === '127.0.0.1') {
      return `http://${currentHost}:4000/api`;
    }
    if (customApiBase) return customApiBase;
    if (envApi) return envApi;
    if (currentHost.includes('onrender.com') || window.location.protocol === 'https:') {
      return PRODUCTION_CLOUD_API;
    }
    return `http://${currentHost}:4000/api`;
  }

  if (customApiBase) return customApiBase;
  if (cachedApiBase) return cachedApiBase;
  if (envApi) return envApi;
  return PRODUCTION_CLOUD_API;
};

export const setApiBase = (url) => {
  if (url) {
    const normalized = normalizeApiBase(url);
    if (isProductionRuntime && isLocalOrLanUrl(normalized)) return;
    cachedApiBase = normalized;
  }
};

/**
 * Quick ping to test if a given API base URL is reachable and healthy.
 */
export async function testApiConnection(baseUrl, customTimeout) {
  try {
    const clean = normalizeApiBase(baseUrl || getApiBase());
    const isCloud = clean.startsWith('https://') || clean.includes('onrender.com');
    const timeoutMs = customTimeout || (isCloud ? 10000 : 2500);
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${clean}/health`, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: controller.signal
    });
    clearTimeout(tid);
    return res.ok;
  } catch (err) {
    return false;
  }
}

/**
 * Resilient API fetch.
 * - Production APKs only call configured HTTPS backend endpoints.
 * - HTTP 4xx responses (including 404 route errors) are returned directly and NEVER disguised as network timeouts.
 * - Only network failures or 502/503/504 gateway errors fail over when multiple candidates exist.
 */
export async function smartApiFetch(route, options = {}) {
  const path = route.startsWith('/') ? route : '/' + route;
  const initialBase = getApiBase();
  const allCandidates = getCandidateApiUrls();
  const candidates = [
    initialBase,
    ...allCandidates.filter(u => u !== initialBase)
  ];

  let lastError = null;
  let lastUnmountedRouteResponse = null;

  for (let i = 0; i < candidates.length; i++) {
    const base = candidates[i];
    const fullUrl = base + path;

    const isCloud = base.startsWith('https://') || base.includes('onrender.com');
    const isLastCandidate = i === candidates.length - 1;
    const defaultTimeout = isCloud
      ? 15000
      : (isLastCandidate ? 10000 : 2500);
    const timeoutMs = options.timeout || defaultTimeout;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const mergedOptions = {
        ...options,
        signal: options.signal || controller.signal
      };

      const res = await fetch(fullUrl, mergedOptions);
      clearTimeout(timeoutId);

      // Fail over on unmounted remote routes when another backend candidate exists
      if (res.status === 404 && i < candidates.length - 1) {
        const preview = await res.clone().text().catch(() => '');
        if (preview.includes('API endpoint not found')) {
          lastUnmountedRouteResponse = res;
          continue;
        }
      }

      // Fail over on transient gateway / upstream delivery errors (502/503/504) if there are other candidates left.
      const isGatewayError = res.status === 502 || res.status === 503 || res.status === 504;
      if (isGatewayError && i < candidates.length - 1) {
        console.warn(`[smartApiFetch] ${base}${path} returned ${res.status}, trying next candidate...`);
        lastError = new Error(`HTTP ${res.status} from ${base}`);
        continue;
      }

      if (res.ok) {
        cachedApiBase = base;
      }
      return res;
    } catch (err) {
      clearTimeout(timeoutId);
      lastError = err;
      if (base === cachedApiBase) {
        cachedApiBase = null;
      }
      if (base === customApiBase) {
        console.warn('[smartApiFetch] Custom API base unreachable, falling back:', customApiBase);
        customApiBase = null;
      }
      continue;
    }
  }

  if (lastUnmountedRouteResponse) {
    return lastUnmountedRouteResponse;
  }

  if (lastError && (lastError.name === 'AbortError' || String(lastError.message).toLowerCase().includes('abort'))) {
    throw new Error('Connection timed out. Please check your internet connection and try again.');
  }

  throw lastError || new Error(`Cannot connect to server across network. Tried: ${candidates.join(', ')}`);
}

export async function parseJsonSafe(res) {
  const raw = await res.text();
  if (!raw || !raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {
      success: false,
      _nonJson: true,
      error: `Unexpected server response (HTTP ${res.status}). Please verify the backend API URL and deployment.`
    };
  }
}

export default {
  PRODUCTION_CLOUD_API,
  normalizeApiBase,
  getCandidateApiUrls,
  getApiBase,
  setApiBase,
  setCustomApiBase,
  getCustomApiBase,
  testApiConnection,
  smartApiFetch,
  parseJsonSafe
};
