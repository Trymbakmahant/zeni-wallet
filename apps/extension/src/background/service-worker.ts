import {
  QORECHAIN_CONFIG,
  AccountActivityClient,
  mergeAccountActivity,
  type AccountActivity,
  type ActivityCursor,
  validateDappRequest,
  DappIntent,
  QoreChainClient,
  EvmTransactionClient,
  ownsZeniId, prepareAuthorizedZeniClaim, reviewZeniClaim, verifySplitParticipant, type IdReview,
  type EvmQuote,
  EVM_READ_METHODS,
  validateEvmRead,
  MAX_DAPP_REQUEST_BYTES,
  DerivedAccountKeys,
  EncryptedVaultEnvelope,
  deriveAccountKeys,
  derivePqcKeypair,
  isValidMnemonic,
  newVaultPasswordError,
  repairPqcPublicKeyHash,
  pqcSign,
  pqcVerify,
  QorTransferClient,
  QorTransferQuote,
  AmmSwapClient,
  AmmQuote,
  NativeTxError,
  NativeTxUpdate,
  swapReceivedAmount,
  transactionExplorerUrl,
  evmToBech32Address,
  bech32ToEvmAddress,
  encryptVault,
  decryptVault,
  openNote,
  retrievePacket,
  type SplitIntent, validateSplit, createSplit, openSplit, parseSplitUrl, splitUrl, deliverPacket, deliverSplitRequests, readSplitHistory,
} from "@zeni/core";
import { ethers, formatEther, parseEther } from "ethers";
import { hegotaIntent, hegotaKey, sendHegotaTransaction, type HegotaIntent } from "@zeni/core/hegota";

interface PendingRequest {
  internalId: string;
  clientReqId: number;
  origin: string;
  title?: string;
  favIconUrl?: string;
  payload: { method: string; params?: any[] };
  account?: string;
  intent?: DappIntent | SplitIntent | HegotaIntent;
  quote?: QorTransferQuote | EvmQuote;
  quoteVersion?: number;
  state: "PENDING" | "APPROVED" | "SIGNING" | "SUBMITTED" | "CONFIRMED" | "FAILED";
  createdAt: number;
  expiresAt: number;
  port?: chrome.runtime.Port;
}

interface VaultData {
  mnemonic: string;
  accounts: DerivedAccountKeys[];
  activeAccountIndex: number;
}

interface HistorySnapshot {
  items: AccountActivity[];
  nextCursor: ActivityCursor | null;
  updatedAt: number | null;
  attemptedAt: number;
  error: string | null;
}

class BackgroundController {
  private client: QoreChainClient;
  private chainHistory = new Map<string, HistorySnapshot>();
  private historyRequests = new Map<string, Promise<HistorySnapshot>>();
  private pendingRequests = new Map<string, PendingRequest>();
  private dAppPorts = new Map<string, chrome.runtime.Port>();
  private transferQuotes = new Map<string, QorTransferQuote>();
  private transferInProgress = false;
  private idReview?: IdReview & { generation: number };
  private kemReview?: { account: DerivedAccountKeys; id: string; expires: number; budget: NonNullable<Awaited<ReturnType<QorTransferClient["kemBudget"]>>> };
  private swapQuotes = new Map<string, AmmQuote>();
  private activityWrites: Promise<void> = Promise.resolve();
  private unlockedVault: VaultData | null = null;
  private autoLockTimeout: any = null;
  private unlockDeadline = 0;
  private vaultGeneration = 0;
  private vaultMutationInProgress = false;
  private approvalInProgress = false;
  private approvalWindowId: number | null = null;
  private approvalWindowOpening: Promise<void> | null = null;
  private storageReady: Promise<void>;

  constructor() {
    this.storageReady = chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
    this.client = new QoreChainClient(QORECHAIN_CONFIG.rpcUrls[0]);
    this.setupPortListener();
    this.setupInternalMessageListener();
    chrome.windows.onRemoved.addListener((id) => {
      if (id !== this.approvalWindowId) return;
      this.approvalWindowId = null;
      // Submitted transactions are already removed from this queue; closing a
      // review window must not pretend that an in-flight broadcast was cancelled.
      for (const pendingId of this.pendingRequests.keys()) this.rejectApproval(pendingId, "Approval window closed");
    });
  }

  // --- Vault Lifecycle ---

  private async getEncryptedVault(): Promise<EncryptedVaultEnvelope | null> {
    const data = await chrome.storage.local.get(["encryptedVault"]);
    return data.encryptedVault || null;
  }

  private resetAutoLock() {
    if (this.autoLockTimeout) clearTimeout(this.autoLockTimeout);
    // Auto-lock after 15 minutes of inactivity
    this.unlockDeadline = Date.now() + 15 * 60 * 1000;
    this.autoLockTimeout = setTimeout(() => {
      this.lockVault();
    }, 15 * 60 * 1000);
  }

  public lockVault() {
    this.vaultGeneration++;
    this.unlockDeadline = 0;
    clearTimeout(this.autoLockTimeout);
    this.unlockedVault = null;
    this.notifyAccountsChanged();
    this.transferQuotes.clear();
    this.kemReview = undefined;
    this.idReview = undefined;
    this.swapQuotes.clear();
    for (const id of this.pendingRequests.keys()) this.rejectApproval(id, "Wallet locked");
    chrome.storage.session?.remove?.(["unlockedSession"]);
  }

  public async isInitialized(): Promise<boolean> {
    const vault = await this.getEncryptedVault();
    return vault !== null;
  }

  public isUnlocked(): boolean {
    if (this.unlockedVault && Date.now() >= this.unlockDeadline) this.lockVault();
    return this.unlockedVault !== null;
  }

  public getActiveAccount(): DerivedAccountKeys | null {
    if (!this.isUnlocked() || !this.unlockedVault) return null;
    return this.unlockedVault.accounts[this.unlockedVault.activeAccountIndex] || null;
  }

  public async createVault(mnemonic: string, password: string): Promise<DerivedAccountKeys> {
    if (await this.isInitialized()) throw new Error("A wallet already exists. Reset it explicitly before creating another.");
    if (typeof mnemonic !== "string" || !isValidMnemonic(mnemonic)) throw new Error("Invalid recovery phrase");
    const credentialError = newVaultPasswordError(password);
    if (credentialError) throw new Error(credentialError);
    const generation = this.vaultGeneration;
    const keys = deriveAccountKeys(mnemonic);
    const vaultData: VaultData = {
      mnemonic,
      accounts: [keys],
      activeAccountIndex: 0,
    };

    const envelope = await encryptVault(vaultData as any, password);
    if (generation !== this.vaultGeneration) throw new Error("Wallet state changed. Try again.");
    await chrome.storage.local.set({
      encryptedVault: envelope,
      lastSeenRelease: chrome.runtime.getManifest().version,
      activeAccountIndex: 0,
      connectedOrigins: [],
      activeAddress: keys.classicalAddress,
      cosmosAddress: keys.cosmosAddress,
      pqcPublicKeyHash: keys.pqcPublicKeyHash,
    });

    if (generation !== this.vaultGeneration) throw new Error("Wallet state changed. Try again.");
    this.unlockedVault = vaultData;
    this.resetAutoLock();
    return keys;
  }

  public async unlockVault(password: string): Promise<DerivedAccountKeys> {
    const generation = this.vaultGeneration;
    const envelope = await this.getEncryptedVault();
    if (!envelope) throw new Error("No vault found");

    const decrypted = (await decryptVault(envelope, password)) as unknown as VaultData;
    if (!Array.isArray(decrypted.accounts) || decrypted.accounts.length < 1 || decrypted.accounts.length > 100) throw new Error("Invalid wallet accounts.");
    const selection = await chrome.storage.local.get(["activeAccountIndex"]);
    const selected = selection.activeAccountIndex ?? decrypted.activeAccountIndex;
    decrypted.activeAccountIndex = Number.isSafeInteger(selected) && selected >= 0 && selected < decrypted.accounts.length ? selected : 0;
    const accounts = decrypted.accounts.map(repairPqcPublicKeyHash);
    if (accounts.some((account, index) => account.pqcPublicKeyHash !== decrypted.accounts[index].pqcPublicKeyHash)) {
      decrypted.accounts = accounts;
      const repaired = await encryptVault(decrypted as any, password);
      if (generation !== this.vaultGeneration) throw new Error("Wallet state changed. Try again.");
      await chrome.storage.local.set({ encryptedVault: repaired });
    }
    if (generation !== this.vaultGeneration) throw new Error("Wallet state changed. Try again.");
    this.unlockedVault = decrypted;
    this.resetAutoLock();

    const active = decrypted.accounts[decrypted.activeAccountIndex];
    await chrome.storage.local.set({
      activeAccountIndex: decrypted.activeAccountIndex,
      activeAddress: active.classicalAddress,
      cosmosAddress: active.cosmosAddress,
      pqcPublicKeyHash: active.pqcPublicKeyHash,
    });
    return active;
  }

  private publicAccounts() {
    if (!this.isUnlocked() || !this.unlockedVault) return [];
    return this.unlockedVault.accounts.map((account, index) => ({
      index, name: `Account ${index + 1}`, address: account.classicalAddress, cosmosAddress: account.cosmosAddress,
    }));
  }

  private notifyAccountsChanged(accounts: string[] = []) {
    for (const port of this.dAppPorts.values()) {
      try { port.postMessage({ event: "accountsChanged", accounts }); } catch { /* Disconnected tab. */ }
    }
  }

  private async changeAccount(index: number, password?: string) {
    if (this.vaultMutationInProgress || this.transferInProgress || this.approvalInProgress) {
      throw new Error("Wait for the current wallet operation before changing accounts.");
    }
    if (!this.isUnlocked() || !this.unlockedVault) throw new Error("Unlock your wallet first.");
    const previous = this.unlockedVault;
    const adding = password !== undefined;
    if (!Number.isSafeInteger(index) || index < 0 || index >= previous.accounts.length + (adding ? 1 : 0)
      || (adding && index !== previous.accounts.length)) throw new Error("Invalid account selection.");
    if (adding && previous.accounts.length >= 100) throw new Error("This wallet supports up to 100 accounts.");
    if (!adding && index === previous.activeAccountIndex) return this.publicAccounts();
    this.vaultMutationInProgress = true;
    const generation = this.vaultGeneration;
    const assertCurrent = () => {
      if (this.vaultGeneration !== generation || !this.isUnlocked() || this.unlockedVault !== previous) {
        throw new Error("Wallet locked or changed. Unlock it and try again.");
      }
    };
    try {
      const next: VaultData = { ...previous, accounts: [...previous.accounts], activeAccountIndex: index };
      let encryptedVault: EncryptedVaultEnvelope | undefined;
      if (adding) {
        if (typeof password !== "string" || password.length > 1024) throw new Error("Invalid password.");
        const envelope = await this.getEncryptedVault();
        if (!envelope) throw new Error("No wallet found.");
        const verified = await decryptVault(envelope, password) as unknown as VaultData;
        assertCurrent();
        if (verified.mnemonic !== previous.mnemonic || verified.accounts.length !== previous.accounts.length) {
          throw new Error("Wallet changed. Lock and unlock before adding an account.");
        }
        next.accounts.push(deriveAccountKeys(previous.mnemonic, "", index));
        encryptedVault = await encryptVault(next as any, password);
      }
      assertCurrent();
      const active = next.accounts[index];
      // Public selection metadata is separate from encrypted key material, so switching needs no password.
      await chrome.storage.local.set({
        ...(encryptedVault ? { encryptedVault } : {}), activeAccountIndex: index,
        activeAddress: active.classicalAddress, cosmosAddress: active.cosmosAddress,
        pqcPublicKeyHash: active.pqcPublicKeyHash, connectedOrigins: [],
      });
      assertCurrent();
      this.vaultGeneration++;
      this.unlockedVault = next;
      this.transferQuotes.clear(); this.swapQuotes.clear();
      for (const id of this.pendingRequests.keys()) this.rejectApproval(id, "Account changed. Reconnect and review a new request.");
      this.notifyAccountsChanged();
      this.resetAutoLock();
      return this.publicAccounts();
    } finally { this.vaultMutationInProgress = false; }
  }

  private activityBelongsTo(item: any, active: DerivedAccountKeys) {
    if (!item.account) return active === this.unlockedVault?.accounts[0]; // Legacy single-account activity.
    return item.account.toLowerCase() === active.cosmosAddress.toLowerCase()
      || item.account.toLowerCase() === active.classicalAddress.toLowerCase();
  }

  private async getChainHistory(address: string, force: boolean, older: boolean): Promise<HistorySnapshot> {
    const previous = this.chainHistory.get(address);
    const running = this.historyRequests.get(address);
    if (running) return running;
    if (previous && ((older && !previous.nextCursor) || (!force && !older && Date.now() - previous.attemptedAt < 30_000))) return previous;
    const work = (async () => {
      try {
        const page = await new AccountActivityClient().page(address, older ? previous?.nextCursor : null);
        const combined = mergeAccountActivity(previous?.items || [],page.items);
        const snapshot: HistorySnapshot = {
          items: combined.slice(0,500), nextCursor: combined.length >= 500 ? null : page.nextCursor,
          updatedAt: Date.now(), attemptedAt: Date.now(), error: null,
        };
        this.chainHistory.set(address,snapshot);
        // Bound memory in the service worker; history is fetched again after a restart.
        while (this.chainHistory.size > 10) this.chainHistory.delete(this.chainHistory.keys().next().value!);
        return snapshot;
      } catch {
        const snapshot: HistorySnapshot = {
          items: previous?.items || [], nextCursor: previous?.nextCursor || null,
          updatedAt: previous?.updatedAt || null, attemptedAt: Date.now(),
          error: "Could not refresh on-chain history. Available activity is shown below. Retry when the network is reachable.",
        };
        this.chainHistory.set(address,snapshot);
        while (this.chainHistory.size > 10) this.chainHistory.delete(this.chainHistory.keys().next().value!);
        return snapshot;
      }
    })();
    this.historyRequests.set(address,work);
    try { return await work; } finally { this.historyRequests.delete(address); }
  }

  // --- DApp Communication Bridge ---

  private setupPortListener() {
    chrome.runtime.onConnect.addListener((port) => {
      if (port.name !== "zeni-dapp-bridge") return;
      const sender = port.sender;
      let origin: string;
      try {
        const url = new URL(sender?.url || "");
        if (sender?.id !== chrome.runtime.id || sender.tab?.id === undefined || sender.frameId !== 0
          || !(url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) || sender.origin !== url.origin) throw new Error("Invalid sender");
        origin = url.origin;
      } catch { port.disconnect(); return; }
      const portKey = crypto.randomUUID();
      this.dAppPorts.set(portKey, port);

      port.onDisconnect.addListener(() => {
        this.dAppPorts.delete(portKey);
        for (const [id, request] of this.pendingRequests) {
          if (request.port === port) this.rejectApproval(id, "Page disconnected");
        }
      });

      let inFlight = 0, requestCount = 0, rateWindow = Date.now();
      port.onMessage.addListener(async (msg: { clientReqId: number; payload: { method: string; params?: any[] } }) => {
        try {
          await this.storageReady;
          if (!msg || !Number.isSafeInteger(msg.clientReqId) || !msg.payload
            || typeof msg.payload.method !== "string" || msg.payload.method.length > 100) {
            port.postMessage({ clientReqId: msg?.clientReqId, error: { code: -32600, message: "Invalid RPC request" } });
            return;
          }
          if (Date.now() - rateWindow >= 1000) { rateWindow = Date.now(); requestCount = 0; }
          if (++requestCount > 30 || inFlight >= 8) throw Object.assign(new Error("Too many wallet requests. Wait before retrying."), { code: -32005 });
          inFlight++;
          try { await this.handleDappRequest(port, msg.clientReqId, origin, msg.payload); }
          finally { inFlight--; }
        } catch (err: any) {
          try { port.postMessage({
            clientReqId: msg?.clientReqId,
            error: { code: err?.code || -32603, message: err?.message || "Internal RPC Error" },
          }); } catch { /* Page disconnected. */ }
        }
      });
    });
  }

  private async handleDappRequest(
    port: chrome.runtime.Port,
    clientReqId: number,
    origin: string,
    payload: { method: string; params?: any[] }
  ) {
    if (this.vaultMutationInProgress) throw new Error("Wallet update in progress. Try again.");
    if (EVM_READ_METHODS.has(payload.method)) {
      let params: unknown[];
      try { params = validateEvmRead(payload.method, payload.params); }
      catch (error) { throw Object.assign(error as Error, { code: -32602 }); }
      const result = await this.client.provider.send(payload.method, params);
      port.postMessage({ clientReqId, result });
      return;
    }
    switch (payload.method) {
      case "eth_chainId":
        port.postMessage({ clientReqId, result: "0x" + QORECHAIN_CONFIG.chainId.toString(16) });
        break;

      case "net_version":
        port.postMessage({ clientReqId, result: QORECHAIN_CONFIG.chainId.toString() });
        break;

      case "eth_accounts": {
        const active = this.getActiveAccount();
        const stored = await chrome.storage.local.get(["connectedOrigins", "activeAddress"]);
        const connectedOrigins = stored.connectedOrigins || [];

        if (active && this.getActiveAccount() === active && !this.vaultMutationInProgress && connectedOrigins.includes(origin)) {
          port.postMessage({ clientReqId, result: [active!.classicalAddress] });
        } else {
          port.postMessage({ clientReqId, result: [] });
        }
        break;
      }

      case "eth_requestAccounts": {
        const active = this.getActiveAccount();
        const stored = await chrome.storage.local.get(["connectedOrigins", "activeAddress"]);
        const connectedOrigins = stored.connectedOrigins || [];

        if (active && this.getActiveAccount() === active && !this.vaultMutationInProgress && connectedOrigins.includes(origin)) {
          port.postMessage({ clientReqId, result: [active!.classicalAddress] });
          return;
        }

        // Queue connection approval request
        await this.queueApproval(port, clientReqId, origin, payload);
        break;
      }

      case "wallet_switchEthereumChain": {
        const params = payload.params;
        if (!Array.isArray(params) || params.length !== 1 || !params[0] || Object.keys(params[0]).length !== 1 || !/^0x[0-9a-f]+$/i.test(params[0].chainId ?? "")) throw Object.assign(new Error("Invalid chain request."), { code: -32602 });
        if (BigInt(params[0].chainId) !== BigInt(QORECHAIN_CONFIG.chainId)) throw Object.assign(new Error("Zeni supports QoreChain Diana testnet (9800) only."), { code: 4902 });
        port.postMessage({ clientReqId, result: null });
        break;
      }
      case "zeni_getHegotaKey":
      case "zeni_sendHegotaTransaction":
      case "eth_sendTransaction":
      case "zeni_createSplit":
      case "zeni_openSplit":
      case "zeni_sendQor":
      case "personal_sign": {
        const active = this.getActiveAccount();
        const stored = await chrome.storage.local.get(["connectedOrigins"]);
        if (!active || !(stored.connectedOrigins || []).includes(origin)) {
          port.postMessage({ clientReqId, error: { code: 4100, message: "Unlock Zeni and connect this website before signing." } });
          return;
        }
        let intent: DappIntent | SplitIntent | HegotaIntent;
        try {
          if (JSON.stringify(payload.params)?.length > MAX_DAPP_REQUEST_BYTES) throw new Error("Request parameters are too large.");
          if (payload.method === "zeni_getHegotaKey" || payload.method === "zeni_sendHegotaTransaction") {
            intent = hegotaIntent(payload.method, payload.params, active.classicalAddress);
          } else {
            intent = ["zeni_createSplit", "zeni_openSplit"].includes(payload.method) ? validateSplit(payload.method, payload.params) : validateDappRequest(payload.method, payload.params, active.classicalAddress);
          }
        } catch (error: any) {
          port.postMessage({ clientReqId, error: { code: -32602, message: error.message } });
          return;
        }
        if (this.getActiveAccount() !== active) throw new Error("Wallet changed. Connect again.");
        await this.queueApproval(port, clientReqId, origin, payload, active.classicalAddress, intent);
        break;
      }

      default:
        port.postMessage({
          clientReqId,
          error: { code: 4200, message: `Method not supported: ${payload.method}` },
        });
    }
  }

  private async queueApproval(
    port: chrome.runtime.Port,
    clientReqId: number,
    origin: string,
    payload: { method: string; params?: any[] },
    account?: string, intent?: DappIntent | SplitIntent | HegotaIntent
  ) {
    this.expireApprovals();
    if (this.vaultMutationInProgress || this.approvalInProgress || this.pendingRequests.size >= 5 || Array.from(this.pendingRequests.values()).some((r) => r.origin === origin)) {
      port.postMessage({ clientReqId, error: { code: -32002, message: "An approval is already pending. Open Zeni to review it." } });
      return;
    }
    const internalId = crypto.randomUUID();
    const req: PendingRequest = {
      internalId,
      clientReqId,
      origin,
      title: port.sender?.tab?.title,
      favIconUrl: port.sender?.tab?.favIconUrl,
      payload: { method: payload.method },
      account, intent,
      state: "PENDING",
      createdAt: Date.now(),
      expiresAt: Date.now() + 5 * 60 * 1000,
      port,
    };

    this.pendingRequests.set(internalId, req);

    // Keep the toolbar badge as a fallback if Chrome cannot create a window.
    chrome.action.setBadgeText({ text: String(this.pendingRequests.size) });
    chrome.action.setBadgeBackgroundColor({ color: "#9939FF" });

    await this.showApprovalWindow();
  }

  private async showApprovalWindow(): Promise<void> {
    if (this.approvalWindowOpening) return this.approvalWindowOpening;
    this.approvalWindowOpening = this.openOrFocusApprovalWindow()
      .catch(() => { /* The request remains available through the toolbar badge. */ })
      .finally(() => { this.approvalWindowOpening = null; });
    return this.approvalWindowOpening;
  }

  private async openOrFocusApprovalWindow(): Promise<void> {
    // A fixed extension-owned URL: request data and dApp URLs never enter navigation.
    const url = chrome.runtime.getURL("index.html?approval=1");
    const contexts = await chrome.runtime.getContexts({ documentUrls: [url] });
    const existingId = contexts.find(context => context.windowId >= 0)?.windowId ?? this.approvalWindowId;
    this.expireApprovals();
    if (!this.pendingRequests.size) return;
    if (existingId != null) {
      this.approvalWindowId = existingId;
      try {
        await chrome.windows.update(existingId, { focused: true, state: "normal" });
        return;
      } catch { this.approvalWindowId = null; /* Window was closed while focusing. */ }
    }
    if (!this.pendingRequests.size) return;
    const window = await chrome.windows.create({ url, type: "popup", width: 400, height: 680, focused: true });
    this.approvalWindowId = window.id ?? null;
    if (!this.pendingRequests.size && window.id != null) {
      await chrome.windows.remove(window.id).catch(() => {});
    }
  }

  private rejectApproval(id: string, message: string) {
    const request = this.pendingRequests.get(id);
    this.pendingRequests.delete(id);
    try { request?.port?.postMessage({ clientReqId: request.clientReqId, error: { code: 4001, message } }); } catch { /* Disconnected. */ }
    chrome.action.setBadgeText({ text: this.pendingRequests.size ? String(this.pendingRequests.size) : "" });
  }

  private expireApprovals() {
    for (const [id, request] of this.pendingRequests) {
      if (request.expiresAt <= Date.now()) this.rejectApproval(id, "Request expired");
    }
  }

  private async writeActivity(change: (history: any[]) => any[]): Promise<void> {
    const work = this.activityWrites.then(async () => {
      const stored = await chrome.storage.local.get(["activityHistory"]);
      await chrome.storage.local.set({ activityHistory: change(stored.activityHistory || []) });
    });
    this.activityWrites = work.catch(() => {});
    return work;
  }

  private async saveNativeActivity(quote: AmmQuote, update: NativeTxUpdate, stage: "registration" | "swap") {
    const item = {
      hash: update.hash, type: stage === "swap" ? "SWAP" : "SETUP", nativeChain: true,
      account: quote.from, tokenIn: quote.tokenIn, tokenOut: quote.tokenOut,
      amountIn: quote.amountIn, minAmountOut: quote.minAmountOut,
      amountOut: stage === "swap" ? swapReceivedAmount(update.receipt, quote.from, quote.tokenOut) : undefined,
      poolId: quote.poolId, timestamp: Date.now(), status: update.status,
      gasCost: `${ethers.formatUnits(update.feeUqor, 6)} QOR`,
      explorerUrl: transactionExplorerUrl(update.hash), error: update.error,
    };
    await this.writeActivity((history) => {
      const previous = history.find((entry) => entry.hash === item.hash);
      return [{ ...item, timestamp: previous?.timestamp || item.timestamp }, ...history.filter((entry) => entry.hash !== item.hash)].slice(0, 100);
    });
  }

  private async reconcileNativeActivity() {
    const stored = await chrome.storage.local.get(["activityHistory"]);
    const pending = (stored.activityHistory || []).filter((item: any) => (item.nativeChain || item.evmChain) && item.status === "PENDING");
    const client = new AmmSwapClient(this.client.provider);
    for (const item of pending) {
      try {
        if (item.evmChain) {
          const receipt = await this.client.provider.getTransactionReceipt(item.hash);
          if (!receipt || receipt.status === null) continue;
          await this.writeActivity((history) => history.map((entry) => entry.hash === item.hash ? {
            ...entry, status: receipt.status === 1 ? "CONFIRMED" : "FAILED",
            gasCost: `${formatEther(receipt.fee)} QOR`,
          } : entry));
          continue;
        }
        const receipt = await client.receipt(item.hash);
        if (!receipt || receipt.code === undefined || BigInt(receipt.height || "0") <= 0n) continue;
        await this.writeActivity((history) => history.map((entry) => entry.hash === item.hash ? {
          ...entry, status: Number(receipt.code) === 0 ? "CONFIRMED" : "FAILED",
          amountOut: item.type === "SWAP" ? swapReceivedAmount(receipt, item.account, item.tokenOut) : undefined,
          error: Number(receipt.code) === 0 ? undefined : receipt.raw_log,
        } : entry));
      } catch { /* Keep uncertain transactions pending; never turn lookup errors into success. */ }
    }
  }

  private async assertNoPendingNative(active: DerivedAccountKeys) {
    await this.reconcileNativeActivity();
    const stored = await chrome.storage.local.get(["activityHistory"]);
    if ((stored.activityHistory || []).some((item: any) => (item.nativeChain || item.evmChain) && item.account === active.cosmosAddress && item.status === "PENDING")) {
      throw new Error("A previous transaction is still pending. Check its explorer link in Activity before sending another.");
    }
  }

  // --- Internal Message Handler for UI ---

  private sendReviewedEvm(active: DerivedAccountKeys, quote: EvmQuote, check: () => void) {
    return new EvmTransactionClient(this.client.provider).send(active, quote, check, async update => {
      await this.writeActivity(history => [{
        hash: update.hash, type: "SETUP", nativeChain: true, account: active.cosmosAddress,
        timestamp: history.find(item => item.hash === update.hash)?.timestamp || Date.now(), status: update.status,
        gasCost: `${ethers.formatUnits(update.feeUqor, 6)} QOR`, error: update.error,
      }, ...history.filter(item => item.hash !== update.hash)].slice(0, 100));
    }, async update => {
      await this.writeActivity(history => [{
        hash: update.hash, type: "TRANSACTION", evmChain: true, evmHash: update.hash,
        account: active.cosmosAddress, from: active.classicalAddress, to: quote.intent.to,
        amount: formatEther(BigInt(quote.intent.value)), token: "QOR", gasCost: "",
        timestamp: history.find(item => item.hash === update.hash)?.timestamp || Date.now(),
        status: update.status, error: update.error,
      }, ...history.filter(item => item.hash !== update.hash)].slice(0, 100));
    });
  }

  private setupInternalMessageListener() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      // Only extension pages may invoke private vault/transfer messages.
      if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL("")) ||
          (message?.type === "EXPORT_ACCOUNT_PRIVATE_KEY" && sender.url !== chrome.runtime.getURL("index.html"))) {
        sendResponse({ success: false, error: "Unauthorized wallet request" });
        return false;
      }
      this.storageReady.then(() => this.handleInternalMessage(message))
        .then((res) => sendResponse({ success: true, data: res }))
        .catch((err) => sendResponse({ success: false, error: err?.message || String(err) }));
      return true; // Keep message channel open for async response
    });
  }

  private async handleInternalMessage(message: any, assertApproval: () => void = () => {}): Promise<any> {
    if (!message || typeof message.type !== "string") throw new Error("Invalid wallet request");
    if (this.vaultMutationInProgress && ["PREPARE_QOR_TRANSFER", "EXECUTE_TRANSFER", "PREPARE_SWAP", "EXECUTE_SWAP", "PREPARE_DAPP_APPROVAL", "RESOLVE_APPROVAL"].includes(message.type)) {
      throw new Error("Wallet update in progress. Try again.");
    }
    switch (message.type) {
      case "GET_SESSION_STATUS": {
        // Route the popup from local vault state without waiting for network balances.
        const stored = await chrome.storage.local.get([
          "encryptedVault", "activeAddress", "cosmosAddress", "pqcPublicKeyHash", "lastSeenRelease",
        ]);
        const active = this.getActiveAccount();
        return {
          accounts: this.publicAccounts(),
          activeAccountIndex: this.unlockedVault?.activeAccountIndex ?? 0,
          isInitialized: !!stored.encryptedVault,
          // Pre-0.1.5 vaults have no marker; an empty profile is never an upgrade.
          pendingRelease: stored.encryptedVault && stored.lastSeenRelease !== chrome.runtime.getManifest().version
            ? chrome.runtime.getManifest().version : null,
          isUnlocked: this.isUnlocked(),
          activeAddress: active?.classicalAddress || stored.activeAddress || null,
          cosmosAddress: active?.cosmosAddress || stored.cosmosAddress || null,
          pqcPublicKeyHash: active?.pqcPublicKeyHash || stored.pqcPublicKeyHash || null,
        };
      }

      case "GET_STATUS": {
        const initialized = await this.isInitialized();
        const unlocked = this.isUnlocked();
        const active = this.getActiveAccount();
        const stored = await chrome.storage.local.get([
          "activeAddress",
          "cosmosAddress",
          "pqcPublicKeyHash",
          "tokenBalances",
        ]);

        const currentAddress =
          active?.classicalAddress ||
          stored.activeAddress ||
          active?.cosmosAddress ||
          stored.cosmosAddress ||
          null;
        const address = active?.cosmosAddress || stored.cosmosAddress
          || (currentAddress ? evmToBech32Address(currentAddress) : null);
        const balances = address
          ? await new AmmSwapClient(this.client.provider).balances(address)
          : { QOR: "0", fUSD: "0", fETH: "0", fBTC: "0" };
        const onChainBalance = balances.QOR;
        const savedTokenBalances = { fUSD: balances.fUSD, fETH: balances.fETH, fBTC: balances.fBTC };

        return {
          isInitialized: initialized,
          isUnlocked: unlocked,
          activeAddress: currentAddress,
          cosmosAddress: active?.cosmosAddress || stored.cosmosAddress || null,
          pqcPublicKeyHash: active?.pqcPublicKeyHash || stored.pqcPublicKeyHash || null,
          onChainBalance,
          tokenBalances: savedTokenBalances,
        };
      }

      case "GET_BALANCE": {
        const active = this.getActiveAccount();
        const stored = await chrome.storage.local.get(["activeAddress", "cosmosAddress"]);
        const target =
          message.address ||
          active?.classicalAddress ||
          stored.activeAddress ||
          active?.cosmosAddress ||
          stored.cosmosAddress;
        if (!target) return { balance: "0.0000" };
        try {
          const bal = await this.client.getNativeBalance(target);
          return { balance: formatEther(bal) };
        } catch (e: any) {
          return { balance: "0.0000", error: e?.message };
        }
      }

      case "CREATE_VAULT": {
        if (this.vaultMutationInProgress) throw new Error("Wallet update already in progress");
        this.vaultMutationInProgress = true;
        try { await this.createVault(message.mnemonic, message.password); return true; }
        finally { this.vaultMutationInProgress = false; }
      }

      case "UNLOCK_VAULT": {
        if (this.vaultMutationInProgress) throw new Error("Wallet update already in progress");
        this.vaultMutationInProgress = true;
        try { await this.unlockVault(message.password); return true; }
        finally { this.vaultMutationInProgress = false; }
      }

      case "ADD_ACCOUNT": {
        if (typeof message.password !== "string") throw new Error("Enter your wallet password.");
        return this.changeAccount(this.unlockedVault?.accounts.length ?? 0, message.password);
      }
      case "SWITCH_ACCOUNT": {
        return this.changeAccount(message.index);
      }

      case "LOCK_VAULT": {
        this.lockVault();
        return true;
      }

      case "RESET_WALLET": {
        if (this.vaultMutationInProgress || this.transferInProgress || this.approvalInProgress) throw new Error("Wait for the current wallet operation before resetting");
        this.lockVault();
        this.chainHistory.clear();
        await chrome.storage.local.clear();
        return true;
      }

      case "EXPORT_ACCOUNT_PRIVATE_KEY": {
        const active = this.getActiveAccount(), generation = this.vaultGeneration;
        const index = this.unlockedVault?.activeAccountIndex;
        if (!active || index === undefined || this.vaultMutationInProgress || message.address !== active.classicalAddress)
          throw new Error("Unlock the selected account and try again.");
        const envelope = await this.getEncryptedVault();
        if (!envelope || typeof message.password !== "string" || !message.password) throw new Error("Enter your wallet password.");
        const vault = await decryptVault(envelope, message.password) as unknown as VaultData;
        if (this.vaultGeneration !== generation || this.getActiveAccount() !== active || this.vaultMutationInProgress)
          throw new Error("Account changed. Open Settings again.");
        const selected = vault.accounts[index];
        if (!selected || selected.classicalAddress !== active.classicalAddress ||
            ethers.computeAddress(selected.classicalPrivateKey) !== active.classicalAddress) throw new Error("Account key could not be verified.");
        return selected.classicalPrivateKey;
      }
      case "EXPORT_MNEMONIC": {
        if (!this.isUnlocked()) throw new Error("Wallet is locked");
        const generation = this.vaultGeneration;
        const envelope = await this.getEncryptedVault();
        if (!envelope) throw new Error("No vault found");
        // Verify password
        const decrypted = (await decryptVault(envelope, message.password)) as unknown as VaultData;
        if (generation !== this.vaultGeneration || !this.isUnlocked()) throw new Error("Wallet is locked");
        return decrypted.mnemonic;
      }

      case "GET_PENDING_APPROVALS": {
        this.expireApprovals();
        return Array.from(this.pendingRequests.values()).map((r) => ({
          internalId: r.internalId,
          origin: r.origin,
          title: r.title,
          favIconUrl: r.favIconUrl,
          payload: r.payload,
          account: r.account, intent: r.intent,
          createdAt: r.createdAt,
        }));
      }

      case "PREPARE_DAPP_APPROVAL": {
        this.expireApprovals();
        const pending = this.pendingRequests.get(message.internalId);
        const active = this.getActiveAccount();
        if (!pending || (pending.intent?.kind !== "transfer" && pending.intent?.kind !== "evm") || !active || active.classicalAddress !== pending.account) throw new Error("Request expired or account changed.");
        if (this.transferInProgress || this.approvalInProgress) throw new Error("Wait for the current wallet operation.");
        const version = pending.quoteVersion = (pending.quoteVersion || 0) + 1;
        pending.quote = undefined;
        const quote = pending.intent.kind === "evm"
          ? await new EvmTransactionClient(this.client.provider).prepare(active, pending.intent)
          : await new QorTransferClient(this.client.provider).prepare(active, pending.intent.to, pending.intent.amount);
        if (pending.quoteVersion !== version) throw new Error("A newer fee review replaced this request.");
        if (this.getActiveAccount() !== active || this.pendingRequests.get(pending.internalId) !== pending || pending.expiresAt <= Date.now()) throw new Error("Request expired or wallet changed.");
        pending.quote = quote;
        return quote;
      }

      case "RESOLVE_APPROVAL": {
        if (this.approvalInProgress) throw new Error("An approval is already being resolved");
        this.expireApprovals();
        const { internalId, approved } = message;
        const pending = this.pendingRequests.get(internalId);
        if (!pending) throw new Error("Request not found or expired");
        if (typeof approved !== "boolean") throw new Error("Invalid approval decision");
        const active = this.getActiveAccount();
        if (approved && !active) throw new Error("Unlock the wallet before approving");

        if (approved && pending.intent) {
          if (active!.classicalAddress !== pending.account) throw new Error("Account changed. Reject this request and reconnect.");
          if ((pending.intent.kind === "transfer" || pending.intent.kind === "evm") && (!pending.quote || pending.quote.id !== message.quoteId || pending.quote.expiresAt <= Date.now())) throw new Error("Review a fresh fee quote before approving.");
        }
        this.pendingRequests.delete(internalId);
        chrome.action.setBadgeText({
          text: this.pendingRequests.size > 0 ? String(this.pendingRequests.size) : "",
        });

        if (!approved) {
          pending.port?.postMessage({
            clientReqId: pending.clientReqId,
            error: { code: 4001, message: "User rejected request" },
          });
          return { resolved: true };
        }

        if (pending.intent) {
          this.approvalInProgress = true;
          const generation = this.vaultGeneration;
          const assertCurrent = () => {
            if (generation !== this.vaultGeneration || this.getActiveAccount() !== active || pending.expiresAt <= Date.now()
              || !Array.from(this.dAppPorts.values()).includes(pending.port!)) throw new Error("Wallet locked, page disconnected, or request expired. Check Activity before retrying.");
          };
          try {
            assertCurrent();
            this.resetAutoLock();
            let result: unknown;
            if (pending.intent.kind === "hegota" || pending.intent.kind === "hegotaKey") {
              const account = {
                mnemonic: this.unlockedVault!.mnemonic, index: this.unlockedVault!.activeAccountIndex,
                classicalPrivateKey: active!.classicalPrivateKey,
              };
              result = pending.intent.kind === "hegotaKey" ? hegotaKey(account)
                : await sendHegotaTransaction(pending.intent, account, assertCurrent);
              assertCurrent();
            } else if (pending.intent.kind === "createSplit") {
              result = await createSplit(active!, pending.intent.draft, assertCurrent);
            } else if (pending.intent.kind === "openSplit") {
              result = await openSplit(active!, pending.intent.link);
              assertCurrent();
            } else if (pending.intent.kind === "message") {
              result = await new ethers.Wallet(active!.classicalPrivateKey).signMessage(ethers.getBytes(pending.intent.hex));
              assertCurrent();
            } else if (pending.intent.kind === "evm") {
              if (this.transferInProgress) throw new Error("A transaction is already in progress.");
              const quote = pending.quote;
              if (quote?.kind !== "evm") throw new Error("Review this contract transaction before approving.");
              this.transferInProgress = true;
              try {
                await this.assertNoPendingNative(active!);
                result = await this.sendReviewedEvm(active!, quote, assertCurrent);
              } finally { this.transferInProgress = false; }
            } else {
              const quote = pending.quote as QorTransferQuote;
              this.transferQuotes.set(quote.id, quote);
              result = (await this.handleInternalMessage({ type: "EXECUTE_TRANSFER", token: "QOR", to: pending.intent.to, amount: pending.intent.amount, quoteId: quote.id }, assertCurrent)).txHash;
            }
            try { pending.port?.postMessage({ clientReqId: pending.clientReqId, result }); } catch { /* Broadcast may have completed after navigation; Activity keeps the hash. */ }
            return { resolved: true };
          } catch (error: any) {
            try { pending.port?.postMessage({ clientReqId: pending.clientReqId, error: { code: -32603, message: error.message } }); } catch { /* Disconnected. */ }
            throw error;
          } finally { this.approvalInProgress = false; }
        }

        // Handle approved connection request
        if (pending.payload.method === "eth_requestAccounts") {
          this.approvalInProgress = true;
          try {
            const stored = await chrome.storage.local.get(["connectedOrigins", "activeAddress"]);
            if (this.getActiveAccount() !== active || !Array.from(this.dAppPorts.values()).includes(pending.port!)) {
              pending.port?.postMessage({ clientReqId: pending.clientReqId, error: { code: 4001, message: "Wallet or page changed. Request a new connection." } });
              throw new Error("Wallet or page changed");
            }
            const origins = new Set(stored.connectedOrigins || []);
            origins.add(pending.origin);
            await chrome.storage.local.set({ connectedOrigins: Array.from(origins) });

            pending.port?.postMessage({
              clientReqId: pending.clientReqId,
              result: [active!.classicalAddress],
            });
          } finally { this.approvalInProgress = false; }
        }

        return { resolved: true };
      }

      case "GET_SPLIT_HISTORY":
      case "CREATE_WALLET_SPLIT":
      case "OPEN_WALLET_SPLIT": {
        const active = this.getActiveAccount(), generation = this.vaultGeneration;
        const check = () => {
          if (!active || active.classicalAddress !== message.account || this.getActiveAccount() !== active || this.vaultGeneration !== generation || this.vaultMutationInProgress) throw new Error("Wallet changed. Open Split again.");
        };
        check();
        if (message.type === "GET_SPLIT_HISTORY") return readSplitHistory(active!,check);
        if (message.type === "CREATE_WALLET_SPLIT") {
          const intent = validateSplit("zeni_createSplit", [message.draft]);
          if (intent.kind !== "createSplit") throw new Error("Invalid split.");
          const links = await createSplit(active!, intent.draft, check), result = [];
          let digests: string[] | undefined;
          if (message.inbox === true) {
            try { digests = await deliverSplitRequests(active!,links,check); } catch { check(); }
          }
          for (const link of links) {
            check();
            const packet: string = digests ? `relay1:${digests[result.length]}` : message.short === true && !message.inbox ? `relay1:${await deliverPacket(link.packet)}` : link.packet;
            result.push({ payer: link.payer, amount: link.amount, delivered: !!digests, url: splitUrl({ ...link, packet }) });
          }
          check();
          return result;
        }
        const link = parseSplitUrl(message.url);
        if (link.packet.startsWith("relay1:")) link.packet = await retrievePacket(link.packet.slice(7));
        check();
        const receipt = await openSplit(active!, link);
        check();
        return { receipt, recipient: link.recipient, amount: link.amount, splitId: link.splitId };
      }

      case "PREPARE_QOR_TRANSFER": {
        const active = this.getActiveAccount();
        if (!active) throw new Error("Wallet is locked");
        if (this.transferInProgress) throw new Error("A transfer is already in progress.");
        const inbox = typeof __ZENI_NOTE_INBOX__ === "string" && __ZENI_NOTE_INBOX__ ? __ZENI_NOTE_INBOX__ : undefined;
        const quote = await new QorTransferClient(this.client.provider).prepare(active, message.to, message.amount, message.note, inbox, message.token);
        if (this.getActiveAccount() !== active) throw new Error("Wallet locked or account changed. Review again.");
        this.transferQuotes.clear();
        this.transferQuotes.set(quote.id, quote);
        return quote;
      }

      case "EXECUTE_TRANSFER": {
        assertApproval();
        // Broadcasts token transfer to QoreChain Testnet
        const { to, amount, token } = message;
        const active = this.getActiveAccount();
        if (!active) throw new Error("Wallet is locked");

        let target = (to || "").trim();
        if (target.startsWith("qor1") || target.startsWith("cosmos1")) {
          target = bech32ToEvmAddress(target);
        }

        try {
          target = ethers.getAddress(target);
        } catch {
          throw new Error("Invalid recipient address format. Must be a valid 0x or qor1 address.");
        }

        let txHash: string;

        {
          try {
            const quote = this.transferQuotes.get(message.quoteId);
            if (!quote || quote.token !== token || quote.from !== active.classicalAddress || quote.to !== target || quote.value !== parseEther(amount.toString()).toString()) {
              throw new Error("Review the native QOR transfer and its fee limits before confirming.");
            }
            if (this.transferInProgress) throw new Error("A transfer is already in progress.");
            this.transferQuotes.delete(quote.id);
            this.transferInProgress = true;
            this.resetAutoLock();
            try {
              await this.assertNoPendingNative(active);
              txHash = await new QorTransferClient(this.client.provider).send(active, quote, () => {
                assertApproval();
                if (this.getActiveAccount() !== active) throw new Error("Wallet locked or account changed. Review the transfer again.");
              }, async (update) => {
                await this.writeActivity((history) => [{
                  hash: update.hash, type: "SETUP", nativeChain: true, account: active.cosmosAddress,
                  timestamp: history.find((item) => item.hash === update.hash)?.timestamp || Date.now(),
                  status: update.status, gasCost: `${ethers.formatUnits(update.feeUqor, 6)} QOR`, error: update.error,
                }, ...history.filter((item) => item.hash !== update.hash)]);
              }, async (update) => {
                const hash = update.hash;
                await this.writeActivity((history) => [{
                  hash, type: "SEND", nativeChain: true, account: active.cosmosAddress, to: quote.to,
                  amount: quote.amount, token: quote.token, timestamp: history.find(item => item.hash === hash)?.timestamp || Date.now(), status: update.status,
                  gasCost: `${ethers.formatUnits(update.feeUqor, 6)} QOR`, error: update.error,
                }, ...history.filter(item => item.hash !== hash)]);
              });
            } finally {
              this.transferInProgress = false;
            }
          } catch (err: any) {
            // Robust extraction of RPC errors to prevent generic "could not coalesce error"
            let errMsg = err?.error?.message || err?.info?.error?.message || "";
            if (!errMsg && typeof err?.message === "string") {
              const jsonMatch = err.message.match(/error=\s*({.*?})/);
              if (jsonMatch) {
                try {
                  const parsed = JSON.parse(jsonMatch[1]);
                  if (parsed?.message) errMsg = parsed.message;
                } catch {}
              }
            }
            if (!errMsg) {
              if (err?.shortMessage && err.shortMessage !== "could not coalesce error") {
                errMsg = err.shortMessage;
              } else if (err?.reason) {
                errMsg = err.reason;
              } else if (err?.message && !err.message.includes("could not coalesce error")) {
                errMsg = err.message;
              }
            }

            if (
              errMsg.includes("has no usable registered post-quantum key")
            ) {
              errMsg = "QoreChain rejected the registered post-quantum key. Check key registration before retrying. Completed setup transactions may have charged fees.";
            } else if (
              errMsg.includes("sender balance < tx cost") ||
              errMsg.includes("insufficient balance") ||
              errMsg.includes("insufficient funds")
            ) {
              errMsg = "Insufficient QOR balance to cover transfer amount and network gas fee.";
            } else if (errMsg.includes("nonce")) {
              errMsg = "Transaction nonce conflict. Please try again.";
            } else if (errMsg) {
              errMsg = errMsg.replace(/\s*\[.*?:[0-9]+\]/g, "").trim();
            }

            throw new Error(errMsg || "Transaction failed to broadcast to QoreChain");
          }
        }

        return { txHash };
      }

      case "CLEAR_ACTIVITY": {
        const active = this.getActiveAccount();
        if (!active) throw new Error("Wallet is locked");
        await this.writeActivity((history) => history.filter((item: any) => !this.activityBelongsTo(item, active) || ((item.nativeChain || item.evmChain) && item.status === "PENDING")));
        return true;
      }

      case "PREPARE_SWAP": {
        const active = this.getActiveAccount();
        if (!active) throw new Error("Wallet is locked");
        if (this.transferInProgress) throw new Error("A transaction is already in progress.");
        await this.assertNoPendingNative(active);
        const quote = await new AmmSwapClient(this.client.provider).prepareSwap(active, message.tokenIn, message.tokenOut, message.amountIn, message.slippageBps);
        if (this.getActiveAccount() !== active) throw new Error("Wallet locked or account changed.");
        for (const [id, old] of this.swapQuotes) if (old.expiresAt < Date.now()) this.swapQuotes.delete(id);
        if (this.swapQuotes.size >= 20) this.swapQuotes.delete(this.swapQuotes.keys().next().value!);
        this.swapQuotes.set(quote.id, quote);
        return quote;
      }

      case "EXECUTE_SWAP": {
        const active = this.getActiveAccount();
        if (!active) throw new Error("Wallet is locked");
        if (this.transferInProgress) throw new Error("A transaction is already in progress.");
        const quote = this.swapQuotes.get(message.quoteId);
        if (!quote || quote.from !== active.cosmosAddress) throw new Error("Review a fresh swap quote before confirming.");
        this.swapQuotes.delete(quote.id);
        this.transferInProgress = true;
        this.resetAutoLock();
        let stage: "registration" | "swap" = "swap";
        try {
          await this.assertNoPendingNative(active);
          return await new AmmSwapClient(this.client.provider).executeSwap(active, quote, () => {
            if (this.getActiveAccount() !== active) throw new Error("Wallet locked or account changed.");
          }, async (update, currentStage) => {
            stage = currentStage;
            await this.saveNativeActivity(quote, update, currentStage);
          });
        } catch (error) {
          if (error instanceof NativeTxError) return {
            hash: error.update.hash, status: error.update.status, stage,
            explorerUrl: transactionExplorerUrl(error.update.hash), error: error.message,
          };
          throw error;
        } finally { this.transferInProgress = false; }
      }

      case "OWNS_ZENI_ID": {
        const active = this.getActiveAccount();
        if (!active || active.classicalAddress !== message.account) throw new Error("Account changed.");
        return ownsZeniId(active.classicalAddress, this.client.provider);
      }
      case "VERIFY_SPLIT_PARTICIPANT": {
        const active = this.getActiveAccount(), generation = this.vaultGeneration;
        if (!active || active.classicalAddress !== message.account) throw new Error("Open Split again.");
        const person = await verifySplitParticipant(message.input, this.client.provider);
        if (this.vaultGeneration !== generation || active !== this.getActiveAccount()) throw new Error("Account changed. Open Split again.");
        return person;
      }
      case "REVIEW_ZENI_ID":
      case "MINT_ZENI_ID": {
        const active = this.getActiveAccount(), generation = this.vaultGeneration;
        if (!active || this.vaultMutationInProgress || this.transferInProgress || this.approvalInProgress) throw new Error("Unlock Zeni and finish the current transaction first.");
        const check = () => { if (this.getActiveAccount() !== active || this.vaultGeneration !== generation || this.vaultMutationInProgress) throw new Error("Account changed. Review again."); };
        if (message.type === "REVIEW_ZENI_ID") {
          this.idReview = undefined;
          const review = await reviewZeniClaim(message.name, active, this.client.provider);
          check(); this.idReview = { ...review, generation };
          return review;
        }
        const review = this.idReview;
        this.idReview = undefined;
        if (!review || review.generation !== generation || review.id !== message.id || review.owner !== active.classicalAddress || review.expiresAt <= Date.now()) throw new Error("Review the Zeni ID claim again.");
        this.transferInProgress = true;
        try {
          await this.assertNoPendingNative(active);
          const quote = await prepareAuthorizedZeniClaim(review, active, this.client.provider, check);
          return await this.sendReviewedEvm(active, quote, check);
        } finally { this.transferInProgress = false; }
      }
      case "REVIEW_KEM":
      case "REGISTER_KEM": {
        const active = this.getActiveAccount();
        if (!active || this.vaultMutationInProgress || this.transferInProgress || this.approvalInProgress) throw new Error("Unlock the wallet and wait for any current transaction.");
        const client = new QorTransferClient(this.client.provider);
        const generation = this.vaultGeneration;
        const check = () => { if (this.getActiveAccount() !== active || generation !== this.vaultGeneration) throw new Error("Account changed. Review again."); };
        if (message.type === "REVIEW_KEM") {
          const budget = await client.kemBudget(active);
          check();
          if (!budget) return { registered: true };
          this.kemReview = { account: active, id: crypto.randomUUID(), expires: Date.now() + 120000, budget };
          return { id: this.kemReview.id, expires: this.kemReview.expires, maxFee: budget.maxFee, bootstrap: budget.registrationRequired };
        }
        const review = this.kemReview;
        this.kemReview = undefined;
        if (!review || review.account !== active || review.id !== message.id || review.expires <= Date.now()) throw new Error("Review registration fees again.");
        this.transferInProgress = true;
        try {
          await this.assertNoPendingNative(active);
          const update = await client.registerKem(active, review.budget, check, async u => {
            await this.writeActivity(history => [{ hash: u.hash, type: "SETUP", nativeChain: true, account: active.cosmosAddress, timestamp: Date.now(), status: u.status, gasCost: `${ethers.formatUnits(u.feeUqor, 6)} QOR`, error: u.error }, ...history.filter(i => i.hash !== u.hash)]);
          });
          return { hash: update.hash };
        } finally { this.transferInProgress = false; }
      }

      case "OPEN_ACTIVITY_NOTE": {
        const active = this.getActiveAccount();
        const item = active && this.chainHistory.get(active.classicalAddress)?.items.find(i => i.hash === message.hash);
        let note = item?.encryptedNote;
        if (active && item?.noteFileRef) {
          const ref = item.noteFileRef;
          const stored = message.packet === undefined ? await chrome.storage.local.get("activityHistory") : undefined;
          const packet = message.packet ?? stored?.activityHistory?.find((i: AccountActivity) => i.hash === item.hash && i.account === active.cosmosAddress)?.importedNoteFile ?? (ref.relay ? await retrievePacket(ref.digest) : undefined);
          if (typeof packet !== "string" || packet.length > 16000 || ethers.sha256(ethers.toUtf8Bytes(packet)) !== ref.digest) throw new Error("This file does not match this payment. Ask the sender for its encrypted note file.");
          note = { ...ref, packet };
        }
        if (!active || !note) throw new Error("No note for this account.");
        const text = await openNote(active, note.packet, note.sender, "transfer", note.units);
        if (active !== this.getActiveAccount()) throw new Error("Wallet changed.");
        if (item?.noteFileRef && message.packet !== undefined) {
          await this.writeActivity(history => {
            const matches = (i: AccountActivity) => i.hash === item.hash && i.account === active.cosmosAddress;
            const previous = history.find(matches);
            return [{ ...(previous ?? item), importedNoteFile: note!.packet }, ...history.filter(i => !matches(i))];
          });
          if (active !== this.getActiveAccount()) throw new Error("Wallet changed.");
        }
        return text;
      }

      case "GET_ACCOUNT_ACTIVITY": {
        const active = this.getActiveAccount();
        if (!active) return { items: [], hasMore: false, updatedAt: null, error: null };
        const generation = this.vaultGeneration;
        const snapshot = await this.getChainHistory(active.classicalAddress, message.force === true, message.older === true);
        const stored = await chrome.storage.local.get(["activityHistory"]);
        if (this.getActiveAccount() !== active || this.vaultGeneration !== generation) throw new Error("Account changed. Refresh activity.");
        const local = (stored.activityHistory || []).filter((item: any) => this.activityBelongsTo(item, active));
        return {
          items: mergeAccountActivity(local,snapshot.items), hasMore: !!snapshot.nextCursor,
          updatedAt: snapshot.updatedAt, error: snapshot.error,
        };
      }

      case "GET_ACTIVITY": {
        const active = this.getActiveAccount();
        if (!active) return [];
        await this.reconcileNativeActivity();
        const historyData = await chrome.storage.local.get(["activityHistory"]);
        if (this.getActiveAccount() !== active) throw new Error("Account changed. Refresh activity.");
        return (historyData.activityHistory || []).filter((item: any) => this.activityBelongsTo(item, active));
      }

      case "GET_MARKETS": {
        return await new AmmSwapClient(this.client.provider).markets();
      }

      case "GET_PRICE_HISTORY": {
        return await new AmmSwapClient(this.client.provider).priceHistory();
      }

      case "SIGN_MESSAGE": {
        const active = this.getActiveAccount();
        if (!active) throw new Error("Unlock Zeni to create a stamp.");
        const text = typeof message.text === "string" ? message.text : "";
        if (!text.trim() || text.length > 2000) throw new Error("Enter a message up to 2000 characters.");
        const payload = `zeni:stamp:v1|${active.classicalAddress}|${text}`;
        const classicalSignature = await new ethers.Wallet(active.classicalPrivateKey).signMessage(ethers.toUtf8Bytes(payload));
        const keypair = derivePqcKeypair(active);
        const pqcSignature = pqcSign(
          keypair.secretKey,
          ethers.getBytes(ethers.keccak256(ethers.toUtf8Bytes(payload)))
        );
        return {
          stamp: {
            spec: "zeni-stamp/v1",
            address: active.classicalAddress,
            pqcPublicKey: ethers.hexlify(keypair.publicKey),
            message: text,
            payload,
            classicalSignature,
            pqcSignature: ethers.hexlify(pqcSignature),
            timestamp: Date.now(),
          },
        };
      }

      case "VERIFY_STAMP": {
        const s = message.stamp;
        if (!s || typeof s !== "object") throw new Error("Paste a Zeni stamp JSON.");
        const address = typeof s.address === "string" ? s.address : "";
        const payload = typeof s.payload === "string" && s.payload.startsWith("zeni:stamp:v1|")
          ? s.payload
          : `zeni:stamp:v1|${address}|${typeof s.message === "string" ? s.message : ""}`;
        let recovered = "";
        let classicalOk = false;
        try {
          recovered = ethers.verifyMessage(ethers.toUtf8Bytes(payload), s.classicalSignature);
          classicalOk = recovered.toLowerCase() === address.toLowerCase();
        } catch { /* malformed classical signature */ }
        let pqcOk = false;
        try {
          pqcOk = pqcVerify(
            ethers.getBytes(s.pqcPublicKey),
            ethers.getBytes(ethers.keccak256(ethers.toUtf8Bytes(payload))),
            ethers.getBytes(s.pqcSignature)
          );
        } catch { /* malformed pqc material */ }
        return { ok: classicalOk && pqcOk, classicalOk, pqcOk, recovered };
      }

      default:
        throw new Error(`Unknown message type: ${message.type}`);
    }
  }
}

// Instantiate controller
new BackgroundController();
