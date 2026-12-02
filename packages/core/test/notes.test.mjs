import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeBase64, sha256, toUtf8Bytes } from 'ethers';
import { createSplit, deriveAccountKeys, deriveKemKeypair, derivePqcKeypair, NOTE_POST, openNote, openSplit, parseAccountActivity, sealNote, validateSplit } from '../dist/index.js';
import { deliverPacket, retrievePacket, splitShares, deliverSplitRequests, readSplitHistory, historyLink, parseSplitUrl } from '../dist/index.js';
import { createRelay } from '../../../apps/relay/src/server.mjs';

const phrase = 'test test test test test test test test test test test junk';
const [owner, alice, bob] = [0, 1, 2].map(i => deriveAccountKeys(phrase, '', i));
const text = 'Dinner: ramen and tea 🍜';
function registry(url) {
  const addr = new URL(url).pathname.split('/').pop();
  const account = [owner, alice, bob].find(a => a.cosmosAddress === addr);
  const kem = url.includes('/kem/');
  return Promise.resolve(Response.json(account ? { found: true, [kem ? 'key' : 'account']: {
    address: addr, algorithm_id: kem ? 2 : 1, possession_proven: true,
    public_key: encodeBase64((kem ? deriveKemKeypair(account) : derivePqcKeypair(account)).publicKey),
  } } : { found: false }));
}

test('Split inbox delivers only to the participants, rejects impersonation, and opens the encrypted receipt', async t => {
  const packets = new Map(), rows = new Map();
  const server = createRelay({allowedOrigins:['https://wallet.example'],noteStore:{
    put:async(k,v)=>packets.set(k,v), get:async k=>packets.get(k) ?? null,
    indexSplits:async batch=>batch.forEach(({split_id,...r})=>rows.set(r.digest,{...r,splitId:split_id,createdAt:new Date().toISOString()})),
    history:async addr=>[...rows.values()].filter(r=>r.sender===addr || r.payer===addr)
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const transport=(url,init)=>fetch(`http://127.0.0.1:${server.address().port}${new URL(url).pathname}`,{...init,headers:{...init.headers,Origin:'https://wallet.example'}});
  const check=()=>{};
  const links=await createSplit(owner,{title:'Private dinner',breakdown:text,total:'8',participants:[owner.cosmosAddress,alice.cosmosAddress],organizer:owner.cosmosAddress},check,registry);
  await deliverSplitRequests(owner,links,check,transport);
  const [row]=await readSplitHistory(alice,check,transport);
  assert.equal(row.amount,'4.0');
  assert.deepEqual(await readSplitHistory(owner,check,transport),[row]);
  assert.deepEqual(await readSplitHistory(bob,check,transport),[]);
  await assert.rejects(readSplitHistory({...bob,cosmosAddress:alice.cosmosAddress},check,transport));
  const link=parseSplitUrl(historyLink(row));link.packet=await retrievePacket(row.digest,transport);
  assert.equal((await openSplit(alice,link,registry)).title,'Private dinner');
  await assert.rejects(openSplit(bob,link,registry));
});

test('organizer counts toward the bill but only friends receive requests', async () => {
  const draft = {title:'Dinner', breakdown:'', total:'10', organizer:owner.cosmosAddress, participants:[owner.cosmosAddress, alice.cosmosAddress]};
  assert.deepEqual(splitShares(draft).map(s => s.amount), ['5.0','5.0']);
  draft.participants.push(bob.cosmosAddress);
  const { draft: checked } = validateSplit('zeni_createSplit', [draft]);
  assert.deepEqual(splitShares(checked).map(s => s.amount), ['3.333334','3.333333','3.333333']);
  const links = await createSplit(owner, checked, () => {}, registry);
  assert.deepEqual(links.map(l => l.payer), draft.participants.slice(1));
  assert.ok(links.every(l => l.amount === '3.333333'));
  assert.equal((await openSplit(alice, links[0], registry)).count, 3);
  await assert.rejects(createSplit(alice, checked, () => {}, registry), /owner changed/);
});

test('relayed Split packets and native payment receipts open without local sender state', async t => {
  const db = new Map(), origin = 'https://split.example';
  const server = createRelay({ allowedOrigins:[origin], noteStore:{ put:(k,v)=>db.set(k,v), get:k=>db.get(k) ?? null } });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const transport = (url, init) => fetch(`http://127.0.0.1:${server.address().port}${new URL(url).pathname}`,{ ...init, headers:{ ...init.headers,Origin:origin } });
  const links = await createSplit(owner,{title:'Dinner', breakdown:text,total:'1.25',participants:[alice.cosmosAddress,bob.cosmosAddress]},()=>{},registry);
  for (const [i,l] of links.entries()) {
    const digest = await deliverPacket(l.packet,transport);
    const link = {...l,packet:await retrievePacket(digest,transport)};
    assert.equal((await openSplit([alice,bob][i],link,registry)).breakdown,text);
    await assert.rejects(openSplit([bob,alice][i],link,registry));
  }
  const packet = await sealNote(owner,alice.cosmosAddress,'transfer','700',text,registry);
  const digest = await deliverPacket(packet,transport);
  const messages = [{'@type':'/cosmos.bank.v1beta1.MsgSend',from_address:owner.cosmosAddress,to_address:alice.cosmosAddress,amount:[{denom:'uqor',amount:'700'}]}];
  const receipt = {txhash:'ab'.repeat(32),height:'1',code:0,timestamp:new Date().toISOString()};
  const {noteFileRef:ref} = parseAccountActivity({body:{messages,memo:`zeni:note:relay1:${digest}`}},receipt,alice.classicalAddress);
  assert.equal(ref.relay,true);
  assert.equal(await openNote(alice,await retrievePacket(ref.digest,transport),ref.sender,'transfer',ref.units,registry),text);
});

test('native receipt reveals only a signed, recipient-bound note for the exact payment', async () => {
  const packet = await sealNote(owner, alice.cosmosAddress, 'transfer', '700', text, registry);
  const again = await sealNote(owner, alice.cosmosAddress, 'transfer', '700', text, registry);
  assert.notEqual(packet, again);
  assert.ok(!packet.includes('ramen'));
  const msgs = [
    { '@type': '/cosmos.bank.v1beta1.MsgSend', from_address: owner.cosmosAddress, to_address: alice.cosmosAddress, amount: [{ denom: 'uqor', amount: '700' }] },
    { '@type': NOTE_POST, poster: owner.cosmosAddress, data: encodeBase64(toUtf8Bytes(packet)) },
  ];
  const receipt = { txhash: 'ab'.repeat(32), height: '1', code: 0, timestamp: new Date().toISOString() };
  const memo = `zeni:note:v1:${sha256(toUtf8Bytes(packet))}`;
  const fileBody = { body: { messages: [msgs[0]], memo } };
  const ref = parseAccountActivity(fileBody, receipt, alice.classicalAddress).noteFileRef;
  assert.equal(ref.digest, sha256(toUtf8Bytes(packet)));
  assert.equal(await openNote(alice, packet, ref.sender, 'transfer', ref.units, registry), text);
  assert.equal(parseAccountActivity(fileBody, { ...receipt, code: 3 }, alice.classicalAddress).noteFileRef, undefined);
  const note = parseAccountActivity({body: {messages: msgs, memo}}, receipt, alice.classicalAddress).encryptedNote;
  const restored = deriveAccountKeys(phrase, '', 1);
  assert.equal(await openNote(restored, note.packet, note.sender, 'transfer', note.units, registry), text);
  for (const [account, sender, units] of [[bob, owner, '700'], [alice, bob, '700'], [alice, owner, '701']]) {
    await assert.rejects(openNote(account, packet, sender.cosmosAddress, 'transfer', units, registry));
  }
  const changed = JSON.parse(packet); changed[8] = changed[8].replace(/^./, changed[8][0] === 'A' ? 'B' : 'A');
  await assert.rejects(openNote(alice, JSON.stringify(changed), owner.cosmosAddress, 'transfer', '700', registry), /signature/);
  msgs[1].poster = bob.cosmosAddress;
  assert.equal(parseAccountActivity({body: {messages: msgs, memo}}, receipt, alice.classicalAddress).encryptedNote, undefined);
});

test('missing or misbound KEM keys never fall back to a public memo', async () => {
  for (const result of [{found: false}, {found: true, key: { address: bob.cosmosAddress, algorithm_id: 2, public_key: encodeBase64(deriveKemKeypair(bob).publicKey) }}]) {
    await assert.rejects(sealNote(owner, alice.cosmosAddress, 'transfer', '5', text, async () => Response.json(result)));
  }
});

test('split links preserve micro-QOR, authenticate all payment fields, and isolate each participant', async () => {
  const draft = { title: 'Dinner', breakdown: text, total: '1.000001', participants: [alice.cosmosAddress, bob.cosmosAddress] };
  const validated = validateSplit('zeni_createSplit', [draft]);
  const links = await createSplit(owner, validated.draft, () => {}, registry);
  assert.deepEqual(links.map(l => l.amount), ['0.500001', '0.5']);
  assert.equal(links[0].splitId, links[1].splitId);
  for (const [i, payer] of [alice, bob].entries()) {
    const l = validateSplit('zeni_openSplit', [links[i]]).link;
    assert.equal((await openSplit(payer, l, registry)).breakdown, text);
    for (const change of [{splitId: crypto.randomUUID()}, {recipient: alice.cosmosAddress}, {amount: '9.0'}, {packet: links[1-i].packet}]) {
      await assert.rejects(openSplit(payer, {...l, ...change}, registry));
    }
  }
  assert.throws(() => validateSplit('zeni_createSplit', [{...draft, participants: [alice.cosmosAddress, alice.cosmosAddress]}]));
});
