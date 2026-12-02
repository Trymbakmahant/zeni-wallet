import { ethers, parseEther } from "ethers";
import { QORECHAIN_CONFIG } from "../account/constants.js";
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
  amountUqor: string;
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
  private async balance(account: DerivedAccountKeys): Promise<bigint> {
    const response = await this.rest(`/cosmos/bank/v1beta1/spendable_balances/${account.cosmosAddress}/by_denom?denom=uqor`);
    if (response.balance?.denom !== 'uqor' || !/^\d+$/.test(response.balance?.amount ?? '')) throw new Error('Could not read spendable QOR balance.');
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

  async prepare(account: DerivedAccountKeys, recipient: string, amount: string, note?: string, inbox?: string): Promise<QorTransferQuote> {
    if (amount !== 'MAX' && !/^\d+(?:\.\d{1,6})?$/.test(amount)) throw new Error('Native QOR transfers support up to 6 decimal places.');
    let units = amount === 'MAX' ? 0n : ethers.parseUnits(amount, 6);
    if (amount !== 'MAX' && units <= 0n) throw new Error('Enter a QOR amount greater than zero.');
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
    const packet = note ? await sealNote(account, evmToBech32Address(to), "transfer", units.toString(), note, this.fetchImpl) : undefined;
    const dataFee = packet && inbox ? await this.postFee(inbox, packet) : 0n;
    const maxFee = feeCap * (status.registered ? 1n : 2n) + dataFee;
    if (amount === 'MAX') units = balance > maxFee ? balance - maxFee : 0n;
    if (units <= 0n || balance < units + maxFee) throw new Error(`Insufficient QOR for the amount and up to ${ethers.formatUnits(maxFee, 6)} QOR in network/setup fees.`);
    const normalized = ethers.formatUnits(units, 6);
    return {
      id: crypto.randomUUID(), kind: 'native-qor', from: account.classicalAddress, to,
      ...(packet ? { note: { packet, inbox, dataFeeUqor: dataFee.toString() } } : {}),
      nativeTo: evmToBech32Address(to), amount: normalized, amountUqor: units.toString(), value: parseEther(normalized).toString(),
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
    if (!/^\d+$/.test(quote.amountUqor) || BigInt(quote.amountUqor) <= 0n
      || ethers.parseUnits(quote.amount, 6) !== BigInt(quote.amountUqor)
      || parseEther(quote.amount).toString() !== quote.value
      || evmToBech32Address(ethers.getAddress(quote.to)) !== quote.nativeTo) throw new Error('Invalid native transfer review.');
    await this.checkNetwork();
    const checkPostingFee = async () => {
      if (!quote.note?.inbox) return;
      const { inbox, packet, dataFeeUqor } = quote.note;
      if (!inbox || !packet || (await this.postFee(inbox, packet)).toString() !== dataFeeUqor) throw new Error("The on-chain note or its fee changed. Review the transfer again.");
    };
    await checkPostingFee();
    if (await this.balance(account) < BigInt(quote.amountUqor) + ethers.parseUnits(quote.maxNetworkFee, 6)) throw new Error('The balance changed since review. Review the transfer again.');
    if (quote.note && !quote.note.inbox) {
      check();
      try { await deliverPacket(quote.note.packet, this.fetchImpl); }
      catch { throw new Error("Encrypted note delivery could not be verified. No QOR sent. Retry later."); }
      check();
    }
    await this.ensureRegistered(account, quote.registrationRequired, quote, check, observeRegistration);
    check();
    if (await this.provider.getCode(quote.to) !== '0x') throw new Error('Contract recipients are not supported by native QOR transfers.');
    if (await this.balance(account) < BigInt(quote.amountUqor) + BigInt(quote.setupFeeCap) + BigInt(quote.note?.dataFeeUqor ?? "0")) throw new Error('The balance changed since review. Review the transfer again.');
    check();
    const messages = [bank.send({
      fromAddress: account.cosmosAddress, toAddress: quote.nativeTo,
      amount: [{ denom: 'uqor', amount: quote.amountUqor }],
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
