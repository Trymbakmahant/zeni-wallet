import { randomBytes } from 'node:crypto';
import { verifyTypedData, getBytes } from 'ethers';
import { bech32 } from 'bech32';
import { digestOf, validPacket } from './note-store.mjs';

const types = { Inbox: [{name:'action',type:'string'},{name:'nonce',type:'bytes32'},{name:'content',type:'string'}] };
const domain = {name:'Zeni Split Inbox',version:'1',chainId:9800};
export function splitInbox(store, now) {
  const challenges = new Map();
  return async (action, input, reply) => {
    if (!store?.history || !store?.indexSplits) return reply(503,{error:'Split history not configured'});
    if (action === 'challenge') {
      for (const [k,v] of challenges) if (v.until <= now()) challenges.delete(k);
      if (challenges.size >= 2000) return reply(429,{});
      if (typeof input?.account !== 'string' || !/^qor1[a-z0-9]{38}$/.test(input.account)) return reply(400,{});
      const nonce = '0x'+randomBytes(32).toString('hex');
      challenges.set(nonce,{account:input.account,until:now()+60000});
      return reply(200,{nonce});
    }
    const {nonce,signature,digests} = input ?? {};
    const challenge = challenges.get(nonce); challenges.delete(nonce);
    if (!challenge || challenge.until <= now() || !Array.isArray(digests) || digests.length > 16 ||
        (action === 'send' ? !digests.length : !!digests.length) || !digests.every(d => typeof d === 'string' && /^0x[0-9a-f]{64}$/.test(d))) return reply(403,{});
    try {
      const signer = verifyTypedData(domain,types,{action,nonce,content:digests.join(',')},signature);
      if (bech32.encode('qor',bech32.toWords(getBytes(signer))) !== challenge.account) return reply(403,{});
    } catch { return reply(403,{}); }
    try {
      if (action === 'history') return reply(200,{rows:await store.history(challenge.account)});
      const rows = [];
      for (const digest of digests) {
        const packet = await store.get(digest);
        if (!validPacket(packet) || digestOf(packet)!==digest) return reply(400,{});
        const [, ,purpose,context,sender,payer] = JSON.parse(packet);
        if (purpose !== 'split' || sender !== challenge.account) return reply(403,{});
        const [split_id,amount] = context.split(':');
        rows.push({digest,sender,payer,split_id,amount});
      }
      await store.indexSplits(rows); return reply(200,{ok:true});
    } catch { return reply(503,{error:'Split storage unavailable'}); }
  };
}
