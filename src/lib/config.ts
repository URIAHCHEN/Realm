const BACKEND_FLAG = import.meta.env.VITE_BACKEND as string | undefined;
const API_BASE_ENV = import.meta.env.VITE_API_BASE as string | undefined;
const SUPA_URL_ENV = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPA_KEY_ENV = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const SCOPE_ENV = import.meta.env.VITE_SYNC_SCOPE as string | undefined;

/** 后端形态：cloudbase = 同源 /api；supabase = 直连 Supabase REST/Auth */
export const BUILD_BACKEND: 'cloudbase' | 'supabase' =
  BACKEND_FLAG === 'cloudbase' ? 'cloudbase' : 'supabase';

export const BUILD_SUPABASE_URL = BUILD_BACKEND === 'cloudbase'
  ? (API_BASE_ENV?.trim() || '/api').replace(/\/+$/, '')
  : (SUPA_URL_ENV?.trim() || '').replace(/\/+$/, '');

export const BUILD_SUPABASE_KEY = BUILD_BACKEND === 'cloudbase' ? 'cloudbase' : (SUPA_KEY_ENV?.trim() || '');
export const BUILD_SCOPE = SCOPE_ENV?.trim() || 'main';

// Changing backends invalidates persisted sync baselines.
export const BUILD_ENV_TAG = `${BUILD_BACKEND}:${BUILD_SUPABASE_URL}`;

export function hasBundledBackend(): boolean {
  return Boolean(BUILD_SUPABASE_URL && BUILD_SUPABASE_KEY);
}
