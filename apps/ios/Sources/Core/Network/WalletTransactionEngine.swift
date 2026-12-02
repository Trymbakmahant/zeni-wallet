import Foundation
import WebKit

struct SwapQuote: Codable, Identifiable, Equatable {
    let id: String
    let tokenIn: String
    let tokenOut: String
    let poolId: String
    let amountIn: String
    let amountOut: String
    let minAmountOut: String
    let swapFee: String
    let impactBps: Int
    let slippageBps: Int
    let registrationRequired: Bool
    let maxNetworkFee: String
    let expiresAt: Double
    var expiration: Date { Date(timeIntervalSince1970: expiresAt / 1000) }
}

struct TransferQuote: Codable, Identifiable, Equatable {
    let id: String
    let from: String
    let to: String
    let amount: String
    let registrationRequired: Bool
    let maxNetworkFee: String
    let kind: String
    let nativeTo: String
    let amountUnits: String
    let token: String
    let expiresAt: Double
    var expiration: Date { Date(timeIntervalSince1970: expiresAt / 1000) }

}

struct TransactionResult: Codable, Equatable {
    let hash: String
    let stage: String
    let status: String
    let explorerUrl: String
    let amountOut: String?
    let error: String?
}

struct WalletActivityTransfer: Codable, Equatable {
    let direction: String
    let amount: String
    let token: String
    let counterparty: String?
}

struct WalletHistoryPage: Decodable {
    let items: [WalletActivityItem]
    let hasMore: Bool
    let updatedAt: Double?
    let error: String?
}

struct SplitShare: Decodable, Identifiable {
    let payer, amount: String
    let url: String?
    var delivered: Bool? = nil
    var id: String { payer }
}
struct SplitHistoryEntry: Decodable, Identifiable {
    let digest, sender, payer, amount, splitId, url: String
    var id: String { digest }
}
struct SplitReceipt: Decodable {
    let title, breakdown, total, payer, recipient, amount, splitId: String
    let count: Int
}
struct PrivateNoteSetup: Decodable {
    let registered: Bool
    let id, maxFee: String?
    let registrationRequired: Bool?
}

struct WalletActivityItem: Codable, Identifiable, Equatable {
    let hash: String
    let account: String
    let nativeChain: Bool
    let stage: String
    let tokenIn: String?
    let tokenOut: String?
    let amountIn: String?
    let amountOut: String?
    let recipient: String?
    let timestamp: Double
    let status: String
    let gasCost: String?
    let error: String?
    let type: String?
    let source: String?
    let transfers: [WalletActivityTransfer]?
    var hasPrivateNote: Bool? = nil
    var id: String { hash.lowercased() }
    var title: String {
        if status == "FAILED" { return "Failed transaction" }
        switch stage {
        case "receive": return "Received"
        case "self": return "Transfer to yourself"
        case "transfer": return status == "CONFIRMED" ? "Sent" : "Send"
        case "registration": return "PQC setup"
        case "zeniId": return "Zeni ID claim"
        case "swap": return status == "CONFIRMED" ? "Swapped" : "Swap"
        default: return "On-chain transaction"
        }
    }

}

struct WalletBalances: Decodable {
    let bank: [String: String]
    let evmQor: String
}

enum WalletEngineError: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self { case .message(let message): return message }
    }
}

/// Executes the same bundled transaction code as the extension in a local, isolated WebKit process.
/// No remote pages/scripts are loaded. Requests are relayed through a native endpoint allowlist.
@MainActor
final class WalletTransactionEngine: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    private var webView: WKWebView?
    private var ready: CheckedContinuation<Void, Error>?
    private var loading: Task<Void, Error>?
    private let session: URLSession
    private let redirectDelegate = WalletNoRedirectDelegate()
    var permitsBroadcast = false
    var permitsIdMint = false
    var onTermination: (() -> Void)?
    var persistActivity: (([WalletActivityItem]) throws -> Void)?

    init(configuration: URLSessionConfiguration = .ephemeral) {
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 30
        configuration.httpShouldSetCookies = false
        session = URLSession(configuration: configuration, delegate: redirectDelegate, delegateQueue: nil)
        super.init()
    }

    private func start() async throws {
        if let loading { return try await loading.value }
        let task = Task { @MainActor in
            guard let url = Bundle.main.url(forResource: "WalletEngine", withExtension: "html") else {
                throw WalletEngineError.message("The wallet engine is missing from the app bundle.")
            }
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = .nonPersistent()
            configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "wallet")
            let view = WKWebView(frame: .zero, configuration: configuration)
            view.navigationDelegate = self
            view.isInspectable = false
            webView = view
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                ready = continuation
                // WebKit exposes WebCrypto to local files, but not to an opaque about:blank document.
                view.loadFileURL(url, allowingReadAccessTo: url)
            }
        }
        loading = task
        do { try await task.value }
        catch { loading = nil; throw error }
    }

    func call<Result: Decodable>(_ method: String, payload: [String: Any] = [:], as type: Result.Type = Result.self) async throws -> Result {
        try await start()
        guard let webView else { throw WalletEngineError.message("Wallet engine is unavailable.") }
        let data = try JSONSerialization.data(withJSONObject: payload)
        let json = String(decoding: data, as: UTF8.self)
        do {
            let value = try await webView.callAsyncJavaScript(
                "return JSON.stringify(await window.ZeniEngine.invoke(method, JSON.parse(payloadJSON)));",
                arguments: ["method": method, "payloadJSON": json], in: nil, contentWorld: .page
            )
            guard let output = value as? String else { throw WalletEngineError.message("Invalid wallet response.") }
            return try JSONDecoder().decode(type, from: Data(output.utf8))
        } catch let error as NSError {
            // WebKit exposes JavaScript's exception message separately from the script and arguments.
            let message = error.userInfo["WKJavaScriptExceptionMessage"] as? String
            throw WalletEngineError.message(message ?? error.localizedDescription)
        }
    }

    func restoreActivity(_ items: [WalletActivityItem]) async throws {
        try await start()
        let json = String(decoding: try JSONEncoder().encode(items), as: UTF8.self)
        _ = try await webView?.callAsyncJavaScript(
            "return await window.ZeniEngine.invoke('restoreActivity', JSON.parse(historyJSON));",
            arguments: ["historyJSON": json], in: nil, contentWorld: .page
        )
    }

    func lock(keepingReview: Bool = false) {
        permitsBroadcast = false
        permitsIdMint = false
        guard let webView else { return }
        let method = keepingReview ? "releaseReviewKeys" : "lock"
        webView.evaluateJavaScript("window.ZeniEngine?.invoke('\(method)', {})", completionHandler: nil)
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.webView === webView, message.frameInfo.isMainFrame,
              let body = message.body as? [String: Any], let kind = body["kind"] as? String else {
            replyHandler(nil, "Invalid wallet message."); return
        }
        Task { @MainActor in
            do {
                switch kind {
                case "activity":
                    let data = try JSONSerialization.data(withJSONObject: body["payload"] ?? [])
                    let items = try JSONDecoder().decode([WalletActivityItem].self, from: data)
                    guard let persistActivity else { throw WalletEngineError.message("Activity storage is unavailable.") }
                    try persistActivity(items)
                    replyHandler(true, nil)
                case "request":
                    guard let payload = body["payload"] as? [String: Any] else {
                        throw WalletEngineError.message("Invalid request.")
                    }
                    replyHandler(try await request(payload), nil)
                default:
                    throw WalletEngineError.message("Unsupported wallet message.")
                }
            } catch { replyHandler(nil, error.localizedDescription) }
        }
    }

    private func request(_ payload: [String: Any]) async throws -> [String: Any] {
        guard let address = payload["url"] as? String, let url = URL(string: address),
              url.scheme == "https", url.user == nil, url.password == nil, url.port == nil,
              ["api-testnet.qore.host", "evm-testnet.qore.host", "zeni-wallet.onrender.com"].contains(url.host ?? ""),
              let method = payload["method"] as? String, ["GET", "POST"].contains(method) else {
            throw WalletEngineError.message("Wallet request is outside QoreChain Diana.")
        }
        let body = (payload["body"] as? String)?.data(using: .utf8)
        let isRelay = url.host == "zeni-wallet.onrender.com"
        if isRelay {
            guard url.query == nil, url.fragment == nil,
                  (url.path.range(of: #"^/v1/notes/0x[0-9a-f]{64}$"#, options: .regularExpression) != nil ||
                   (method == "POST" && ["/v1/split/challenge", "/v1/split/history", "/v1/split/send"].contains(url.path))),
                  (body?.count ?? 0) <= 32768 else { throw WalletEngineError.message("Invalid note relay request.") }
        } else if method == "POST" {
            if url.host == "api-testnet.qore.host" {
                guard ["/cosmos/tx/v1beta1/simulate", "/cosmos/tx/v1beta1/txs"].contains(url.path) else {
                    throw WalletEngineError.message("Unsupported native wallet request.")
                }
                if url.path == "/cosmos/tx/v1beta1/txs", !permitsBroadcast {
                    throw WalletEngineError.message("Wallet locked. No further transaction was broadcast.")
                }
            } else {
                guard let body,
                      let rpc = try JSONSerialization.jsonObject(with: body) as? [String: Any],
                      let rpcMethod = rpc["method"] as? String else {
                    throw WalletEngineError.message("Invalid EVM request.")
                }
                let readMethods = ["eth_chainId", "eth_gasPrice", "eth_getCode", "eth_getBalance",
                                   "eth_getTransactionCount", "eth_getTransactionReceipt", "eth_getTransactionByHash",
                                   "eth_blockNumber", "eth_getBlockByNumber", "eth_estimateGas", "eth_call"]
                let rawMint = rpcMethod == "eth_sendRawTransaction" && permitsBroadcast && permitsIdMint
                guard readMethods.contains(rpcMethod) || rawMint || rpcMethod == "eth_maxPriorityFeePerGas" else {
                    throw WalletEngineError.message("Wallet request is not authorized.")
                }
            }
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if isRelay { request.setValue("https://ios.zeni-wallet.app", forHTTPHeaderField: "Origin") }
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse, data.count <= 8_000_000 else {
            throw WalletEngineError.message("Invalid QoreChain response.")
        }
        return ["status": response.statusCode, "body": String(decoding: data, as: UTF8.self)]
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready?.resume(); ready = nil
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        ready?.resume(throwing: error); ready = nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        ready?.resume(throwing: error); ready = nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let target = navigationAction.request.url, target.isFileURL,
              target == Bundle.main.url(forResource: "WalletEngine", withExtension: "html") else {
            decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        permitsBroadcast = false
        onTermination?()
        ready?.resume(throwing: WalletEngineError.message("Wallet engine stopped. Unlock again."))
        ready = nil
        loading = nil
        self.webView = nil
    }
}

private final class WalletNoRedirectDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
