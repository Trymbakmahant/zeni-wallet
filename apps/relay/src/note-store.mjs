import { createHash } from 'node:crypto';

export const digestOf = packet => '0x' + createHash('sha256').update(packet).digest('hex');
export function validPacket(packet) {
  if (typeof packet !== 'string' || Buffer.byteLength(packet) > 16000) return false;
  let p;
  try { p = JSON.parse(packet); } catch { return false; }
  if (!Array.isArray(p) || p.length !== 10 || !p.every(x => typeof x === 'string') || JSON.stringify(p) !== packet) return false;
  const b64 = (s, min, max) => {
    const bytes = Buffer.from(s, 'base64');
    return bytes.length >= min && bytes.length <= max && bytes.toString('base64') === s;
  };
  return p[0] === 'zeni-note/1' && p[1] === 'qorechain-diana' &&
    (p[2] === 'transfer' ? /^(?:(?:fUSD|fETH|fBTC):)?\d{1,78}$/.test(p[3]) : p[2] === 'split' && /^[0-9a-f-]{36}:\d{1,18}(?:\.\d{1,6})?$/.test(p[3])) &&
    [p[4], p[5]].every(a => /^qor1[a-z0-9]{38}$/.test(a)) && b64(p[6],1568,1568) && b64(p[7],12,12) &&
    b64(p[8],17,4112) && b64(p[9],4627,4627);
}

export function supabaseNotes(base, key, transport = fetch) {
  if (!base && !key) return null;
  if (!base || !key || new URL(base).protocol !== 'https:') throw new Error('Configure HTTPS SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY together.');
  const endpoint = new URL('/rest/v1/zeni_note_packets', base);
  async function request(query, init, table = endpoint) {
    const res = await transport(table.href + query, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...init.headers } });
    if (!res.ok) throw new Error('Storage unavailable');
    return res;
  }
  return {
    async indexSplits(rows) {
      await request('?on_conflict=digest',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify(rows)},new URL('zeni_split_history',endpoint));
    },
    async history(account) {
      const result = await request(`?or=(sender.eq.${account},payer.eq.${account})&select=digest,sender,payer,splitId:split_id,amount,createdAt:created_at&order=created_at.desc,digest.desc&limit=50`,
        {method:'GET'},new URL('zeni_split_history',endpoint));
      return result.json();
    },
    async put(digest, packet) {
      await request('?on_conflict=digest', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ digest, packet }) });
    },
    async get(digest) {
      const res = await request(`?digest=eq.${encodeURIComponent(digest)}&select=packet&limit=1`, { method: 'GET' });
      return (await res.json())[0]?.packet ?? null;
    },
  };
}
