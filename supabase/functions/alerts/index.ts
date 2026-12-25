// Sends one alert to members' phones. The database calls this with the id of an alert that can be taken only once,
// so it needs no other password; anyone else calling it gets nothing. See supabase/alerts.sql.
import webpush from 'npm:web-push@3.6.7';
declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void }; // given by Supabase

const url = Deno.env.get('SUPABASE_URL')!;
const secrets = Deno.env.get('SUPABASE_SECRET_KEYS');
const key = secrets ? JSON.parse(secrets).default : Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
async function rpc(name: string, args: unknown) {
  // Only the older kind of key is a token that also belongs in Authorization.
  const headers = { 'Content-Type': 'application/json', apikey: key, ...(key.startsWith('ey') && { Authorization: `Bearer ${key}` }) };
  const res = await fetch(`${url}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`${name}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

Deno.serve(async (req) => {
  if (req.method === 'GET') {
    const { publicKey, privateKey } = webpush.generateVAPIDKeys();
    await rpc('alert_setup', { url: `${url}/functions/v1/alerts`, public_key: publicKey, private_key: privateKey }); // keeps the first keys
    return new Response('Alerts are ready.');
  }
  const { alert } = await req.json().catch(() => ({}));
  if (!/^[0-9a-f-]{36}$/.test(alert)) return new Response('Bad request', { status: 400 });
  const job = await rpc('take_alert', { alert });
  if (!job) return new Response('Nothing to send', { status: 404 });

  // Answers at once and sends afterwards: the database handles one call at a time, so a slow push service would hold up the next alert.
  EdgeRuntime.waitUntil(deliver(job).catch((e) => console.error('Not finished:', e)));
  return new Response('Sending', { status: 202 });
});

async function deliver(job: { title: string; body: string; page: string; public_key: string; private_key: string; devices: webpush.PushSubscription[] }) {
  const vapidDetails = { subject: 'https://nzinc.org.np', publicKey: job.public_key, privateKey: job.private_key };
  const text = JSON.stringify({ title: job.title, body: job.body, page: job.page });
  const gone: string[] = [];
  let sent = 0;
  await Promise.all(job.devices.map(async (device) => {
    try {
      const { endpoint, method, headers, body } = webpush.generateRequestDetails(device, text, { vapidDetails, TTL: 86400, urgency: 'high' });
      const res = await fetch(endpoint, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(15e3) });
      if (res.ok) sent++;
      else if (res.status === 404 || res.status === 410) gone.push(device.endpoint); // the app was removed or alerts were blocked
      else console.error('Push service said', res.status, (await res.text()).slice(0, 200));
    } catch (e) { console.error('Not sent:', e); }
  }));
  if (gone.length) await rpc('drop_devices', { endpoints: gone });
  console.log(`Sent to ${sent} of ${job.devices.length} devices, ${gone.length} gone`);
}
