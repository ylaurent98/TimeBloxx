// Server-only key/value storage in Supabase (table public.live_secrets), used by the public live dashboard.
// Needs SUPABASE_SERVICE_ROLE_KEY in the Vercel environment. Never send these values to the browser.
const supabaseUrl = () => (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
const serviceKey = () => process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export const liveStoreReady = () => Boolean(supabaseUrl() && serviceKey());

const headers = () => ({
  apikey: serviceKey(),
  Authorization: `Bearer ${serviceKey()}`,
  "Content-Type": "application/json",
});

export async function readSecret(id) {
  const res = await fetch(`${supabaseUrl()}/rest/v1/live_secrets?id=eq.${encodeURIComponent(id)}&select=data`, { headers: headers() });
  if (!res.ok) {
    throw new Error(`Couldn't read saved settings (${res.status})`);
  }
  const rows = await res.json();
  return rows[0]?.data ?? null;
}

export async function writeSecret(id, data) {
  const res = await fetch(`${supabaseUrl()}/rest/v1/live_secrets?on_conflict=id`, {
    method: "POST",
    headers: { ...headers(), Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ id, data, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) {
    throw new Error(`Couldn't save settings (${res.status})`);
  }
}
