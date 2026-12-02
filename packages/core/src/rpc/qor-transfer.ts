import { ethers, parseEther } from "ethers";
import { AMM_ASSETS, QORECHAIN_CONFIG, transferNoteContext, type AmmAsset } from "../account/constants.js";
import { bank, msg, recommendedGasPriceUqor } from "@qorechain/sdk";
import { deriveKemKeypair, lookupKem, sealNote } from "../crypto/notes.js";
import { bech32ToEvmAddress, evmToBech32Address, type DerivedAccountKeys } from "../crypto/derivation.js";
import { NativeTransactionClient, NATIVE_GAS_CAP, NOTE_POST, type NativeTxObserver, type NativeFeeBudget } from "./native-transaction.js";
import { deliverPacket } from "./note-relay.js";
export { parseAccountSequence } from "./native-transaction.js";
export const DEFAULT_NOTE_INBOX = "zeni-notes";

export interface QorTransferQuote {
  id: string;
  kind: "native-qor";
  from: string;
  to: string;
  nativeTo: string;
  amount: string;
  token: AmmAsset;
  amountUnits: string;
  value: string;
  registrationRequired: boolean;
  setupGasPrice: string;
  setupFeeCap: string;
  maxNetworkFee: string;
  expiresAt: number;
  note?: { packet: string; inbox?: string; dataFeeUqor: string };
}

/** Registration is a one-time bootstrap; the bank transfer itself is always hybrid signed. */
export class QorTransferClient extends NativeTransactionClient {
  private async balance(account: DerivedAccountKeys, token: AmmAsset = "QOR"): Promise<bigint> {
    const { denom } = AMM_ASSETS[token];
    const response = await this.rest(`/cosmos/bank/v1beta1/spendable_balances/${account.cosmosAddress}/by_denom?denom=${encodeURIComponent(denom)}`);
    if (response.balance?.denom !== denom || !/^\d+$/.test(response.balance?.amount ?? '')) throw new Error(`Could not read spendable ${token} balance.`);
    return BigInt(response.balance.amount);
  }

  async kemBudget(account: DerivedAccountKeys) {
    await this.checkNetwork();
    const status = await this.status(account);
    const key = await lookupKem(account.cosmosAddress, this.fetchImpl);
    if (key) {
      const pair = deriveKemKeypair(account);
      try {
        if (ethers.hexlify(key) !== ethers.hexlify(pair.publicKey)) throw new Error("Another KEM key is registered. Zeni will not replace it.");
        return null;
      } finally { pair.secretKey.fill(0); }
    }
    const setupGasPrice = await recommendedGasPriceUqor({ rest: QORECHAIN_CONFIG.restUrl, fetch: this.fetchImpl });
    const cap = (NATIVE_GAS_CAP * ethers.parseUnits(setupGasPrice, 12) + 10n ** 12n - 1n) / 10n ** 12n;
    const total = cap * (status.registered ? 1n : 2n);
    if (cap <= 0n || await this.balance(account) < total) throw new Error("Insufficient spendable QOR for key registration fees.");
    return { setupGasPrice, setupFeeCap: cap.toString(), registrationRequired: !status.registered, maxFee: ethers.formatUnits(total, 6) };
  }

  async registerKem(account: DerivedAccountKeys, budget: NativeFeeBudget & { registrationRequired: boolean }, check: () => void, observe: NativeTxObserver) {
    await this.checkNetwork();
    await this.ensureRegistered(account, budget.registrationRequired, budget, check, observe);
    if (await lookupKem(account.cosmosAddress, this.fetchImpl)) throw new Error("KEM registry changed. Review again.");
    const pair = deriveKemKeypair(account);
    try {
      return await this.broadcastNative(account, msg.pqc.registerKemKey({ sender: account.cosmosAddress, algorithmId: 2, publicKey: pair.publicKey }), false, budget, check, observe);
    } finally { pair.secretKey.fill(0); }
  }

  private async postFee(inbox: string, packet: string) {
    if (!/^[a-z0-9-]{1,64}$/.test(inbox)) throw new Error("Invalid Zeni note inbox configuration.");
    const [{ rollup }, { params }] = await Promise.all([this.rest(`/qorechain/rdk/v1/rollup/${inbox}`).catch(error => {
      if (error.status === 404) throw new Error(`The operator must provision the "${inbox}" on-chain inbox on Diana before confidential payments can be sent. Your recipient does not need to register again.`);
      throw error;
    }), this.rest("/qorechain/rdk/v1/params")]);
    if (rollup?.rollup_id !== inbox || rollup.status !== "active" || rollup.sequencing !== "based" || rollup.privacy || rollup.execution_vm) throw new Error("The configured inbox is not an active, public, arbitrary-data based inbox on Diana.");
    const size = ethers.toUtf8Bytes(packet).length;
    if (!/^\d+$/.test(params?.posted_data_fee_per_byte) || !(size <= Number(params.max_posted_data_bytes))) throw new Error("Cannot price this encrypted packet.");
    return BigInt(Math.max(1024, size)) * BigInt(params.posted_data_fee_per_byte);
  }

  async prepare(account: DerivedAccountKeys, recipient: string, amount: string, note?: string, inbox?: string, token: AmmAsset = "QOR"): Promise<QorTransferQuote> {
    if (!Object.hasOwn(AMM_ASSETS, token)) throw new Error("Unsupported Diana asset.");
    const { decimals } = AMM_ASSETS[token];
    if (amount !== 'MAX' && !new RegExp(`^\\d{1,60}(?:\\.\\d{1,${decimals}})?$`).test(amount)) throw new Error(`${token} supports up to ${decimals} decimal places.`);
    let units = amount === 'MAX' ? 0n : ethers.parseUnits(amount, decimals);
    if (amount !== 'MAX' && units <= 0n) throw new Error('Enter an amount greater than zero.');
    const target = recipient.trim();
    const to = ethers.getAddress(target.toLowerCase().startsWith('qor1') ? bech32ToEvmAddress(target) : target);
    if (to === ethers.ZeroAddress) throw new Error('The zero address cannot receive this transfer.');
    await this.checkNetwork();
    const [status, code, setupGasPrice, balance] = await Promise.all([
      this.status(account), this.provider.getCode(to),
      recommendedGasPriceUqor({ rest: QORECHAIN_CONFIG.restUrl, fetch: this.fetchImpl }), this.balance(account),
    ]);
    if (code !== '0x') throw new Error('Contract recipients are not supported by native QOR transfers.');
    const price = ethers.parseUnits(setupGasPrice, 12);
    if (price <= 0n) throw new Error('Invalid network fee price.');
    const feeCap = (NATIVE_GAS_CAP * price + 10n ** 12n - 1n) / 10n ** 12n;
    if (amount === 'MAX' && note) throw new Error('Enter an exact amount for a confidential transfer.');
    const packet = note ? await sealNote(account, evmToBech32Address(to), "transfer", transferNoteContext(token, units.toString()), note, this.fetchImpl) : undefined;
    const dataFee = packet && inbox ? await this.postFee(inbox, packet) : 0n;
    const maxFee = feeCap * (status.registered ? 1n : 2n) + dataFee;
    const available = token === 'QOR' ? balance - maxFee : await this.balance(account, token);
    if (amount === 'MAX') units = available;
    if (balance < maxFee) throw new Error(`Insufficient QOR for up to ${ethers.formatUnits(maxFee, 6)} QOR in network/setup fees.`);
    if (units <= 0n || units > available) throw new Error(`Insufficient ${token} after reserving network fees in QOR.`);
    const normalized = ethers.formatUnits(units, decimals);
    return {
      id: crypto.randomUUID(), kind: 'native-qor', from: account.classicalAddress, to,
      ...(packet ? { note: { packet, inbox, dataFeeUqor: dataFee.toString() } } : {}),
      nativeTo: evmToBech32Address(to), token, amount: normalized, amountUnits: units.toString(), value: parseEther(normalized).toString(),
      registrationRequired: !status.registered, setupGasPrice, setupFeeCap: feeCap.toString(),
      maxNetworkFee: ethers.formatUnits(maxFee, 6), expiresAt: Date.now() + 120_000,
    };
  }

  async send(account: DerivedAccountKeys, quote: QorTransferQuote, assertUnlocked: () => void = () => {},
    observeRegistration?: NativeTxObserver, observeTransfer?: NativeTxObserver): Promise<string> {
    const check = () => {
      assertUnlocked();
      if (quote.kind !== 'native-qor' || quote.from !== account.classicalAddress || quote.expiresAt <= Date.now()) throw new Error('The transfer review expired or changed. Review the native transfer again.');
    };
    check();
    if (!Object.hasOwn(AMM_ASSETS, quote.token) || !/^\d+$/.test(quote.amountUnits) || BigInt(quote.amountUnits) <= 0n
      || ethers.parseUnits(quote.amount, AMM_ASSETS[quote.token].decimals) !== BigInt(quote.amountUnits)
      || parseEther(quote.amount).toString() !== quote.value
      || evmToBech32Address(ethers.getAddress(quote.to)) !== quote.nativeTo) throw new Error('Invalid native transfer review.');
    await this.checkNetwork();
    const checkPostingFee = async () => {
      if (!quote.note?.inbox) return;
      const { inbox, packet, dataFeeUqor } = quote.note;
      if (!inbox || !packet || (await this.postFee(inbox, packet)).toString() !== dataFeeUqor) throw new Error("The on-chain note or its fee changed. Review the transfer again.");
    };
    await checkPostingFee();
    const checkFunds = async (fees: bigint) => {
      const units = BigInt(quote.amountUnits);
      if (await this.balance(account) < fees + (quote.token === 'QOR' ? units : 0n) ||
          (quote.token !== 'QOR' && await this.balance(account, quote.token) < units)) throw new Error('The balance changed since review. Review the transfer again.');
    };
    await checkFunds(ethers.parseUnits(quote.maxNetworkFee, 6));
    if (quote.note && !quote.note.inbox) {
      check();
      try { await deliverPacket(quote.note.packet, this.fetchImpl); }
      catch { throw new Error(`Encrypted note delivery could not be verified. No ${quote.token} sent. Retry later.`); }
      check();
    }
    await this.ensureRegistered(account, quote.registrationRequired, quote, check, observeRegistration);
    check();
    if (await this.provider.getCode(quote.to) !== '0x') throw new Error('Contract recipients are not supported by native QOR transfers.');
    await checkFunds(BigInt(quote.setupFeeCap) + BigInt(quote.note?.dataFeeUqor ?? "0"));
    check();
    const messages = [bank.send({
      fromAddress: account.cosmosAddress, toAddress: quote.nativeTo,
      amount: [{ denom: AMM_ASSETS[quote.token].denom, amount: quote.amountUnits }],
    })];
    if (quote.note?.inbox) {
      const { inbox, packet } = quote.note;
      if (quote.registrationRequired) await checkPostingFee();
      messages.push({ typeUrl: NOTE_POST, value: { poster: account.cosmosAddress, rollupId: inbox, data: ethers.toUtf8Bytes(packet) } });
    }
    const memo = quote.note ? `zeni:note:${quote.note.inbox ? "v1" : "relay1"}:${ethers.sha256(ethers.toUtf8Bytes(quote.note.packet))}` : undefined;
    const result = await this.broadcastNative(account, messages, false, quote, check, observeTransfer, memo);
    return result.hash;
  }
}
