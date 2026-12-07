import { defineConfig, loadEnv } from 'vite';

// The Supabase URL and public key can come from our own names (VITE_SUPABASE_*) or from the names the Vercel
// Supabase integration creates (NEXT_PUBLIC_SUPABASE_*, SUPABASE_*). Only these two public values are passed to
// the browser; secret keys such as SUPABASE_SERVICE_ROLE_KEY are never read here.
function isSecret(k) {
  k = String(k || '').trim();
  if (k.startsWith('sb_secret_')) return true;
  try { return JSON.parse(Buffer.from(k.split('.')[1], 'base64url').toString()).role === 'service_role'; } catch { return false; }
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const pick = (...names) => names.map(n => env[n]).find(v => v && String(v).trim()) || '';
  const url = pick('VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL');
  const key = pick('VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY', 'SUPABASE_ANON_KEY',
    'SUPABASE_PUBLISHABLE_KEY');
  if (isSecret(key)) throw new Error('[expenses] The Supabase key given is a SECRET (service_role or sb_secret_) key. Use the publishable or anon key instead; a secret key must never go into a website.');
  if (!url || !key) console.warn('[expenses] Supabase URL or public key not set: building in local mode (data stays in the browser).');
  else console.log('[expenses] Building with Supabase:', url);
  return {
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(url.trim()),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(key.trim()),
    },
  };
});
