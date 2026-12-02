import SwiftUI
import CoreImage.CIFilterBuiltins
import UIKit

enum TransactionDestination: String, Identifiable {
    case send, receive, swap, wallet, activity, split, zeniId
    var id: Self { self }
    var title: LocalizedStringKey {
        switch self {
        case .send: "Send Tokens"
        case .receive: "Receive Assets"
        case .swap: "In-Wallet Swap"
        case .split: "Split bill"
        case .zeniId: "Claim your Zeni ID"
        case .wallet: "Your Wallet"
        case .activity: "Activity"
        }
    }
}

struct WalletTransactionSheet: View {
    let state: AppState
    let destination: TransactionDestination
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            TransactionSheetHeader(destination: destination) { dismiss() }
                .disabled(state.isTransacting || state.isAuthenticating)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if destination == .activity {
                        TransactionActivityView(state: state)
                    } else if destination == .receive, let account = state.activeAccount {
                        ReceiveAssetsView(evmAddress: account.evmAddress, cosmosAddress: account.cosmosAddress)
                        PrivateNotesSetupView(state: state).id(account.evmAddress)
                    } else if !state.hasWallet || destination == .wallet {
                        WalletAccessView(state: state)
                    } else if destination == .send {
                        TransferForm(state: state).id(state.activeAccount?.evmAddress)
                    } else if destination == .zeniId {
                        ClaimZeniId(state: state).id(state.activeAccount?.evmAddress)
                    } else if destination == .split {
                        SplitBillForm(state: state)
                    } else {
                        SwapForm(state: state)
                    }
                }
                .padding(20)
                .frame(maxWidth: 620)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Color.zeniSheet)
        .foregroundStyle(.white)
        .tint(.zeniAccent)
        .preferredColorScheme(.dark)
        .presentationBackground(Color.zeniSheet)
        .presentationCornerRadius(28)
        .presentationDragIndicator(.visible)
        .presentationDetents([.large])
        .interactiveDismissDisabled(state.isTransacting || state.isAuthenticating)
    }
}

private struct TransactionSheetHeader: View {
    let destination: TransactionDestination
    let close: () -> Void

    private var icon: String {
        switch destination {
        case .send: "paperplane"
        case .receive: "qrcode"
        case .swap: "arrow.up.arrow.down"
        case .split: "receipt"
        case .zeniId: "person.text.rectangle"
        case .wallet: "wallet.pass"
        case .activity: "clock"
        }
    }

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: icon).font(.subheadline)
                .foregroundStyle(Color.zeniAccent)
                .frame(width: 36, height: 36)
                .background(Color.zeniAccent.opacity(0.15), in: Circle())
            VStack(alignment: .leading, spacing: 4) {
                Text(destination.title).font(.headline)
                if destination == .swap {
                    Text("QoreChain native AMM · Testnet").font(.caption2).foregroundStyle(Color.zeniMuted)
                }
            }
            Spacer(minLength: 8)
            Button(action: close) {
                Image(systemName: "xmark").font(.subheadline)
                    .foregroundStyle(Color.zeniMuted)
                    .frame(width: 44, height: 44)
                    .background(Color.zeniCard, in: Circle())
            }.buttonStyle(.plain).accessibilityLabel("Close")
        }
        .padding(.horizontal, 20).padding(.top, 24).padding(.bottom, 14)
        .overlay(alignment: .bottom) { Color.zeniBorder.frame(height: 1).padding(.horizontal, 20) }
    }
}

private struct ReceiveAssetsView: View {
    let evmAddress: String
    let cosmosAddress: String
    @State private var useNativeAddress = true
    @State private var qrImage: UIImage?

    private var selectedAddress: String { useNativeAddress ? cosmosAddress : evmAddress }

    var body: some View {
        VStack(spacing: 22) {
            Picker("QR address type", selection: $useNativeAddress) {
                Text("EVM").tag(false)
                Text("Native").tag(true)
            }.pickerStyle(.segmented)
            VStack(spacing: 12) {
                if let qrImage {
                    Image(uiImage: qrImage).interpolation(.none).resizable().scaledToFit()
                        .frame(width: 200, height: 200)
                        .padding(14).background(.white, in: RoundedRectangle(cornerRadius: 18))
                        .accessibilityLabel("Receive QR code for " + selectedAddress)
                } else {
                    Text("Use the address below to receive assets.").font(.caption)
                }
                Text(useNativeAddress ? "Native QoreChain address" : "EVM address")
                    .font(.caption).foregroundStyle(Color.zeniMuted)
            }.padding(.vertical, 8)
            ReceiveAddressRow(title: "EVM Address (0x)", address: evmAddress)
            ReceiveAddressRow(title: "Native Address (qor1)", address: cosmosAddress)
            Label("Only send assets on QoreChain Diana Testnet.", systemImage: "checkmark.shield")
                .font(.caption).foregroundStyle(Color.zeniMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
        .task(id: selectedAddress) {
            let filter = CIFilter.qrCodeGenerator()
            filter.message = Data(selectedAddress.utf8)
            filter.correctionLevel = "M"
            if let output = filter.outputImage,
               let image = CIContext().createCGImage(output, from: output.extent) {
                qrImage = UIImage(cgImage: image)
            } else { qrImage = nil }
        }
    }
}

private struct ReceiveAddressRow: View {
    let title: LocalizedStringKey
    let address: String
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).foregroundStyle(Color.zeniMuted)
                Spacer()
                if copied { Text("Copied!").foregroundStyle(Color.zeniGreen) }
            }.font(.caption)
            Button {
                UIPasteboard.general.string = address
                copied = true
            } label: {
                HStack(spacing: 12) {
                    Text(address).font(.system(.caption, design: .monospaced))
                        .lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 0)
                    Image(systemName: copied ? "checkmark" : "square.on.square")
                        .foregroundStyle(copied ? Color.zeniGreen : Color.zeniMuted)
                }
                .frame(maxWidth: .infinity, minHeight: 30)
                .padding(12).zeniSurface(.black, radius: 12)
            }.buttonStyle(.plain).accessibilityLabel("Copy address " + address)
        }
        .task(id: copied) {
            if copied {
                try? await Task.sleep(for: .seconds(2))
                copied = false
            }
        }
    }
}

private struct WalletAccessView: View {
    let state: AppState
    @State private var mnemonic = ""
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(spacing: 14) {
                ZeniBrandMark()
                VStack(spacing: 0) {
                    Text("Zeni").font(.system(.largeTitle, design: .default).weight(.black))
                    Text("Wallet").font(.title.weight(.heavy)).foregroundStyle(.white.opacity(0.85))
                }
                Text(state.hasWallet ? "Welcome back" : "The Zen of Web3")
                    .font(.subheadline).foregroundStyle(Color.zeniMuted)
            }.frame(maxWidth: .infinity).padding(.vertical, 24)
            Text(state.hasWallet ? "Your QoreChain wallet" : "Import your wallet")
                .font(.headline)
            if let account = state.activeAccount {
                Text(account.evmAddress).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                Text(account.cosmosAddress).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
            }
            if !state.hasWallet {
                Text("Enter the recovery phrase from your extension wallet. It stays on this device, protected by the Keychain and Face ID or Touch ID.")
                    .font(.subheadline).foregroundStyle(Color.zeniMuted)
                SecureField("Recovery phrase", text: $mnemonic)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding(16).transactionCard()
                    .disabled(state.isAuthenticating)
                Text("Use your recovery phrase, not your extension password. Device passcode and enrolled biometrics are required.")
                    .font(.caption).foregroundStyle(Color.zeniMuted)
            }
            if let error { TransactionErrorView(message: error) }
            if let error = state.walletError { TransactionErrorView(message: error) }
            if state.hasWallet {
                Text("Balances and transaction previews are available without unlocking. Face ID or Touch ID is requested when you confirm a transaction or message signature.")
                    .font(.subheadline).foregroundStyle(Color.zeniMuted)
                Button("Refresh balances") { Task { await state.refresh() } }
                    .buttonStyle(ZeniPrimaryButtonStyle())
                    .disabled(state.isRefreshing)
            } else {
                Button {
                    Task {
                        error = nil
                        do {
                            let phrase = mnemonic
                            mnemonic = ""
                            try await state.importWallet(mnemonic: phrase)
                        } catch { self.error = error.localizedDescription }
                    }
                } label: {
                    HStack {
                        if state.isAuthenticating { ProgressView() }
                        Text("Import Wallet")
                    }.frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(ZeniPrimaryButtonStyle())
                .disabled(state.isAuthenticating || (!state.hasWallet && mnemonic.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
            }
        }
    }
}

private struct ClaimZeniId: View {
    let state: AppState
    @State private var name = ""
    @State private var review: AppState.IdReview?
    @State private var busy = false
    @State private var message = ""
    @State private var submittedHash: String?
    @FocusState private var editing: Bool
    private var label: String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.hasSuffix(".zeni") ? String(trimmed.dropLast(5)) : trimmed
    }
    private var validName: Bool { label.range(of: #"^[a-z0-9]{3,20}\z"#, options: .regularExpression) != nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 16) {
                Label("ZENI ID", systemImage: "person.text.rectangle").font(.caption.monospaced().bold())
                (Text(verbatim: label.isEmpty ? "yourname" : label) + Text(".zeni").foregroundColor(.zeniAccent))
                    .font(.system(.largeTitle, design: .serif).weight(.medium))
                    .fixedSize(horizontal: false, vertical: true)
                Text(submittedHash != nil ? "Claim submitted" : review == nil ? "Your name for payments and splits." : "Review before minting.")
                    .font(.subheadline)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(20)
            .background(LinearGradient(colors: [Color.zeniAccent.opacity(0.24), Color.zeniCard], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 22))
            if let submittedHash {
                Label("Waiting for confirmation", systemImage: "clock")
                Text("Check Activity or the explorer for the final status.").foregroundStyle(Color.zeniMuted)
                TransactionExplorerLink(state: state, hash: submittedHash)
            } else if review == nil {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Choose a name").font(.headline)
                    TextField("e.g. ravi", text: $name).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .focused($editing).submitLabel(.done).onSubmit { editing = false }
                        .padding(12).zeniSurface().accessibilityLabel("Zeni ID name")
                        .onChange(of: name) { message = "" }
                    Text("3–20 lowercase letters or numbers.").font(.caption).foregroundStyle(Color.zeniMuted)
                }
            }
            if let review {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Receiving wallet").foregroundStyle(Color.zeniMuted)
                    Text(verbatim: review.owner).font(.callout.monospaced()).textSelection(.enabled)
                    Divider()
                    LabeledContent("Maximum fees", value: "\(review.maxFee) QOR")
                }.padding(16).zeniSurface()
                Button("Edit name") { self.review = nil; message = "" }
            }
            if submittedHash == nil {
                Text("No mint price. Network fees apply. Losing or replacing the registered signing key can lock this name permanently.")
                    .font(.footnote).foregroundStyle(Color.zeniMuted)
                Button(busy ? "Working…" : review == nil ? "Review claim" : "Authorize mint") {
                    editing = false; busy = true; message = ""
                    Task {
                        defer { busy = false }
                        do {
                            if let review {
                                let hash = try await state.mintId(review.id)
                                self.review = nil; submittedHash = hash
                            } else { review = try await state.reviewId(name) }
                        } catch { review = nil; message = error.localizedDescription }
                    }
                }.buttonStyle(ZeniPrimaryButtonStyle()).disabled(!validName)
            }
            if !message.isEmpty { Text(message).textSelection(.enabled) }
        }.disabled(busy).padding(.vertical, 8).font(.subheadline)
    }
}

private struct SendRecipientPicker: View {
    let state: AppState
    @Binding var address: String
    @State private var useName = true
    @State private var input = ""
    @State private var busy = false
    @State private var recipient: AppState.HandleRecipient?
    @State private var error: String?
    @FocusState private var editing: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Send to", systemImage: "person.crop.circle").font(.headline)
            Picker("Recipient type", selection: $useName) {
                Text("Zeni ID").tag(true)
                Text("Wallet address").tag(false)
            }.pickerStyle(.segmented).onChange(of: useName) {
                address = ""; recipient = nil; error = nil; editing = false
            }
            if !useName {
                TextField("0x… or qor1…", text: $address)
                    .font(.subheadline.monospaced()).autocorrectionDisabled().textInputAutocapitalization(.never)
                    .padding(12).zeniSurface(.zeniSheet, radius: 12).accessibilityLabel("Recipient wallet address")
            } else {
                if let recipient {
                    let confirmed = address == recipient.address
                    Label(confirmed ? "Selected recipient" : "Check receiving address", systemImage: confirmed ? "checkmark.circle.fill" : "person.text.rectangle")
                        .font(.caption.bold()).foregroundStyle(confirmed ? Color.zeniGreen : Color.zeniMuted)
                    Text(verbatim: recipient.handle).font(.title3.bold())
                    Text(verbatim: recipient.address).font(.footnote.monospaced()).textSelection(.enabled)
                    if !confirmed {
                        let key = "zeni.qorex.diana." + recipient.handle
                        if let old = UserDefaults.standard.string(forKey: key), old != recipient.address {
                            Label("This name has changed wallets. Previously: \(old). Check with your friend.", systemImage: "exclamationmark.triangle.fill")
                                .font(.footnote).foregroundStyle(.orange)
                        }
                        Button("Confirm recipient") {
                            UserDefaults.standard.set(recipient.address, forKey: key)
                            address = recipient.address
                        }.buttonStyle(ZeniPrimaryButtonStyle())
                    }
                    Button("Choose another friend") { self.recipient = nil; address = ""; input = ""; editing = true }
                        .buttonStyle(.bordered)
                } else {
                    HStack {
                        Image(systemName: "magnifyingglass").foregroundStyle(Color.zeniMuted).accessibilityHidden(true)
                        TextField("ravi.zeni", text: $input).autocorrectionDisabled().textInputAutocapitalization(.never)
                            .focused($editing).submitLabel(.search).onSubmit { lookup() }
                            .accessibilityLabel("Friend’s Zeni ID").onChange(of: input) { error = nil }
                    }.padding(12).zeniSurface(.zeniSheet, radius: 12)
                    Button(action: lookup) {
                        HStack { if busy { ProgressView().tint(.white) }; Text(busy ? "Looking up name…" : "Find friend") }
                    }.buttonStyle(ZeniPrimaryButtonStyle()).disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if let error { TransactionErrorView(message: error) }
            }
        }.padding(16).transactionCard().disabled(busy)
    }

    private func lookup() {
        let name = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !busy, !name.isEmpty else { return }
        busy = true; editing = false; error = nil
        Task {
            defer { busy = false }
            do { recipient = try await state.resolveHandle(name) }
            catch { self.error = error.localizedDescription }
        }
    }
}

private struct TransferForm: View {
    let state: AppState
    @State private var symbol = "QOR"
    @State private var recipient = ""
    @State private var amount = ""
    @State private var note = ""
    @State private var quote: TransferQuote?
    @State private var result: TransactionResult?
    @State private var isWorking = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let result {
                TransactionResultView(state: state, result: result)
            } else {
                Text("QoreChain Diana Testnet").font(.caption).foregroundStyle(Color.zeniMuted)
                TransactionAssetPicker(title: "Asset", tokens: state.tokens, symbol: $symbol)
                    .disabled(isWorking || quote != nil)
                SendRecipientPicker(state: state, address: $recipient).disabled(isWorking || quote != nil)
                HStack {
                    Text("Amount").font(.caption).foregroundStyle(Color.zeniMuted)
                    Spacer(minLength: 8)
                    Text("Available: \(state.tokens.first(where: { $0.symbol == symbol })?.balance ?? "0") \(symbol)")
                        .font(.caption).foregroundStyle(Color.zeniMuted)
                    Spacer()
                    Button("MAX") { prepare(maximum: true) }
                        .disabled(isWorking || quote != nil || !note.isEmpty || recipient.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .frame(minHeight: 44)
                }
                TransactionAmountField(amount: $amount, symbol: symbol).disabled(isWorking || quote != nil)
                Group {
                    TextField("Private payment note (optional)", text: $note, axis: .vertical)
                        .padding(14).transactionCard().disabled(isWorking || quote != nil)
                    if !note.isEmpty {
                        Text("Only the note is private. Zeni checks encrypted delivery before sending \(symbol).").font(.caption)
                    }
                }
                HStack {
                    Label("Network fee", systemImage: "fuelpump")
                        .foregroundStyle(Color.zeniMuted)
                    Spacer()
                    Text(quote.map { $0.maxNetworkFee + " QOR" } ?? "Paid in QOR · calculated on review")
                }.font(.caption).padding(14).transactionCard()
                if let error { TransactionErrorView(message: error) }
                if let quote {
                    TransferReview(quote: quote)
                    Button("Edit transfer") { self.quote = nil; error = nil }.disabled(isWorking)
                    QuoteConfirmButton(expiration: quote.expiration, title: "Authorize & Send", isWorking: isWorking) {
                        Task {
                            isWorking = true
                            error = nil
                            defer { isWorking = false }
                            do { result = try await state.execute(quoteID: quote.id, isSwap: false, note: note) }
                            catch { self.quote = nil; self.error = error.localizedDescription }
                        }
                    }
                } else {
                    TransactionPrimaryButton(title: "Review Transfer", isWorking: isWorking) { prepare(maximum: false) }
                        .disabled(isWorking || amount.isEmpty || recipient.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }

    private func prepare(maximum: Bool) {
        Task {
            isWorking = true
            error = nil
            defer { isWorking = false }
            do {
                let next = try await state.prepareTransfer(recipient: recipient.trimmingCharacters(in: .whitespacesAndNewlines), amount: maximum ? "MAX" : amount, token: symbol, note: note)
                quote = next
                amount = next.amount
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct TransferReview: View {
    let quote: TransferQuote

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Review transfer").font(.headline)
            TransactionDetail(title: "Amount", value: quote.amount + " " + quote.token)
            Text("Recipient").font(.caption).foregroundStyle(Color.zeniMuted)
            Text(quote.to).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
            TransactionDetail(title: "Maximum network fees", value: quote.maxNetworkFee + " QOR")
            Text("This native transfer is signed with both your classical and post-quantum keys. Native recipient: \(quote.nativeTo)")
                .font(.caption)
            if quote.registrationRequired {
                Text("First-time registration uses your classical key and proof of possession before the hybrid-signed transfer.").font(.caption)
            }
            Text("Completed setup fees remain charged if a later step fails.")
                .font(.caption).foregroundStyle(Color.zeniMuted)
        }.padding(16).transactionCard()
    }
}

private struct SwapForm: View {
    let state: AppState
    @State private var tokenIn = "QOR"
    @State private var tokenOut = "fUSD"
    @State private var amount = ""
    @State private var slippageBps = 50
    @State private var quote: SwapQuote?
    @State private var reviewed: SwapQuote?
    @State private var result: TransactionResult?
    @State private var isQuoting = false
    @State private var isWorking = false
    @State private var error: String?
    @State private var requestID = UUID()

    private var inputs: String { "\(tokenIn)|\(tokenOut)|\(amount)|\(slippageBps)|\(reviewed != nil)|\(isWorking)|\(result != nil)" }
    private var activeQuote: SwapQuote? { reviewed ?? quote }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let result {
                TransactionResultView(state: state, result: result)
            } else {
                VStack(spacing: 0) {
                    SwapAssetCard(title: "You Pay", tokens: state.tokens, symbol: $tokenIn,
                                  excludedSymbol: tokenOut, amount: $amount,
                                  balance: state.tokens.first(where: { $0.symbol == tokenIn })?.balance ?? "0",
                                  maximumDisabled: isQuoting, maximum: maximum)
                        .disabled(isWorking || reviewed != nil)
                    Button {
                        let previous = tokenIn; tokenIn = tokenOut; tokenOut = previous
                    } label: {
                        Image(systemName: "arrow.up.arrow.down").font(.subheadline)
                            .frame(width: 44, height: 44).zeniSurface(radius: 22)
                    }
                    .buttonStyle(.plain).foregroundStyle(Color.zeniAccent)
                    .accessibilityLabel("Reverse swap direction")
                    .disabled(isWorking || reviewed != nil)
                    .padding(.vertical, -6).zIndex(1)
                    SwapAssetCard(title: "You Receive", tokens: state.tokens, symbol: $tokenOut,
                                  excludedSymbol: tokenIn, amount: .constant(activeQuote?.amountOut ?? "—"),
                                  balance: state.tokens.first(where: { $0.symbol == tokenOut })?.balance ?? "0",
                                  isOutput: true, isQuoting: isQuoting)
                        .disabled(isWorking || reviewed != nil)
                }
                HStack {
                    Label("Slippage tolerance", systemImage: "slider.horizontal.3")
                        .foregroundStyle(Color.zeniMuted)
                    Spacer()
                    Menu {
                        Picker("Slippage tolerance", selection: $slippageBps) {
                            Text("0.1%").tag(10)
                            Text("0.5%").tag(50)
                            Text("1.0%").tag(100)
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Text((Double(slippageBps) / 100).formatted() + "%")
                            Image(systemName: "chevron.down")
                        }.padding(.vertical, 12)
                    }.disabled(isWorking || reviewed != nil)
                }.font(.caption)
                if let error { TransactionErrorView(message: error) }
                if let activeQuote { SwapReview(quote: activeQuote) }
                if let reviewed {
                    Button("Edit / refresh quote") { self.reviewed = nil; quote = nil; error = nil }.disabled(isWorking)
                    QuoteConfirmButton(expiration: reviewed.expiration, title: "Confirm & Swap", isWorking: isWorking) {
                        Task {
                            isWorking = true
                            error = nil
                            defer { isWorking = false }
                            do { result = try await state.execute(quoteID: reviewed.id, isSwap: true) }
                            catch { self.reviewed = nil; quote = nil; self.error = error.localizedDescription }
                        }
                    }
                } else {
                    TransactionPrimaryButton(title: "Review Swap", isWorking: isQuoting || isWorking) {
                        reviewed = quote
                        error = nil
                    }.disabled(quote == nil || isQuoting || isWorking)
                }
            }
        }
        .task(id: inputs) { await refreshQuote() }
    }

    private func refreshQuote() async {
        let id = UUID()
        requestID = id
        guard reviewed == nil, !isWorking, result == nil else { isQuoting = false; return }
        quote = nil
        guard !amount.isEmpty else { isQuoting = false; return }
        isQuoting = true
        do {
            try await Task.sleep(for: .milliseconds(400))
            while !Task.isCancelled {
                do {
                    let next = try await state.prepareSwap(tokenIn: tokenIn, tokenOut: tokenOut, amount: amount, slippageBps: slippageBps)
                    guard requestID == id, !Task.isCancelled else { return }
                    quote = next
                    error = nil
                } catch {
                    guard requestID == id, !Task.isCancelled else { return }
                    quote = nil
                    self.error = error.localizedDescription
                }
                isQuoting = false
                try await Task.sleep(for: .seconds(20))
            }
        } catch { if requestID == id { isQuoting = false } }
    }

    private func maximum() {
        Task {
            isWorking = true
            error = nil
            defer { isWorking = false }
            do {
                let next = try await state.prepareSwap(tokenIn: tokenIn, tokenOut: tokenOut, amount: "MAX", slippageBps: slippageBps)
                amount = next.amountIn
                reviewed = next
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct SwapReview: View {
    let quote: SwapQuote

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            TransactionDetail(title: "Pool", value: "#" + quote.poolId + " · " + quote.tokenIn + "/" + quote.tokenOut)
            TransactionDetail(title: "Minimum received", value: quote.minAmountOut + " " + quote.tokenOut)
            TransactionDetail(title: "Swap fee (included)", value: quote.swapFee + " " + quote.tokenIn)
            TransactionDetail(title: "Price impact", value: (Double(quote.impactBps) / 100).formatted() + "%")
            TransactionDetail(title: "Maximum network fees", value: quote.maxNetworkFee + " QOR")
            if quote.registrationRequired {
                Text("Includes first-time PQC registration. Completed setup fees remain charged if the swap fails.")
                    .font(.caption).foregroundStyle(Color.zeniMuted)
            }
            Text("Uses native bank balances. Quotes refresh until you review.")
                .font(.caption).foregroundStyle(Color.zeniMuted)
        }.padding(16).transactionCard()
    }
}

private struct QuoteConfirmButton: View {
    let expiration: Date
    let title: LocalizedStringKey
    let isWorking: Bool
    let action: () -> Void

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            VStack(alignment: .leading, spacing: 10) {
                if context.date >= expiration {
                    Text("Quote expired. Edit and review again.").font(.caption).foregroundStyle(.orange)
                } else {
                    Text("Review expires \(expiration, style: .relative)")
                        .font(.caption).foregroundStyle(Color.zeniMuted)
                }
                TransactionPrimaryButton(title: title, isWorking: isWorking, action: action)
                    .disabled(isWorking || context.date >= expiration)
            }
        }
    }
}

private struct TransactionExplorerLink: View {
    let state: AppState
    let hash: String
    @State private var url: URL?
    @State private var loading = true
    @State private var failed = false
    @State private var attempt = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let url {
                Link(destination: url) {
                    HStack {
                        Label("View on Explorer", systemImage: "safari").font(.subheadline.bold())
                        Spacer()
                        Image(systemName: "arrow.up.right").accessibilityHidden(true)
                    }
                    .padding(.horizontal, 16).frame(minHeight: 46)
                    .foregroundStyle(.black).background(Color.zeniAccent, in: RoundedRectangle(cornerRadius: 12))
                }.buttonStyle(.plain).accessibilityHint("Opens this transaction on the Diana testnet explorer.")
            }
            else if loading { ProgressView("Finding explorer link…").font(.caption).frame(minHeight: 44) }
            else {
                Text(failed ? "Explorer lookup unavailable." : "Waiting for explorer indexing.").font(.caption)
                Button { attempt += 1 } label: {
                    Label("Retry explorer lookup", systemImage: "arrow.clockwise").frame(minHeight: 44)
                }
            }
        }
        .task(id: "\(hash)-\(attempt)") {
            loading = true; failed = false; url = nil
            do {
                let resolved = try await state.explorerURL(for: hash)
                guard !Task.isCancelled else { return }
                url = resolved
            } catch { if !Task.isCancelled { failed = true } }
            if !Task.isCancelled { loading = false }
        }
    }
}

private struct TransactionResultView: View {
    let state: AppState
    let result: TransactionResult

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Image(systemName: result.status == "CONFIRMED" ? "checkmark.circle" : result.status == "FAILED" ? "xmark.circle" : "clock")
                .font(.largeTitle).foregroundStyle(Color.zeniAccent)
            Text(result.status == "CONFIRMED" ? "Transaction confirmed" : result.status == "FAILED" ? "Transaction failed" : "Transaction pending")
                .font(.title2.bold())
            Text("Stage: \(result.stage)").font(.subheadline)
            if let amount = result.amountOut { Text("Received: \(amount)") }
            if let error = result.error { TransactionErrorView(message: error) }
            Text(result.hash).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
            TransactionExplorerLink(state: state, hash: result.hash)

            Text("Select Testnet in the explorer. Activity keeps the transaction status, including any setup transactions.")
                .font(.caption).foregroundStyle(Color.zeniMuted)
        }
    }
}

struct TransactionActivityView: View {
    let state: AppState

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Button { Task { await state.refreshActivity() } } label: {
                    Label("Refresh activity", systemImage: "arrow.clockwise")
                }.disabled(state.isRefreshingActivity || !state.hasWallet)
                if state.isRefreshingActivity { ProgressView() }
            }
            if let error = state.activityError { TransactionErrorView(message: error) }
            if state.activity.isEmpty && !state.isRefreshingActivity {
                ContentUnavailableView("No transactions found", systemImage: "clock",
                    description: Text("Incoming transfers and indexed on-chain activity appear here alongside transactions made in Zeni."))
            }
            ForEach(state.activity) { item in
                WalletActivityRow(state: state, item: item)
            }
            if state.activityHasMore {
                Button("Load older activity") { Task { await state.refreshActivity(older: true) } }
                    .disabled(state.isRefreshingActivity)
            }
            Text("Includes indexed native transfers, swaps, and plain EVM QOR transfers. Token log-only transfers, internal contract transfers, and SVM activity may be missing. Up to 500 on-chain transactions are kept in this session.")
                .font(.caption2).foregroundStyle(Color.zeniMuted)
        }
        .task(id: state.activeAccount?.evmAddress) {
            while !Task.isCancelled {
                await state.refreshActivity()
                do { try await Task.sleep(for: .seconds(30)) } catch { return }
            }
        }
    }
}

private struct WalletActivityRow: View {
    let state: AppState
    let item: WalletActivityItem
    @State private var note: String?
    @State private var noteError: String?
    @State private var loadingNote = false
    @State private var noteRequest = UUID()
    @Environment(\.scenePhase) private var phase

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label(item.title, systemImage: item.stage == "receive" ? "arrow.down.left" : "arrow.up.right")
                    .font(.headline)
                    .foregroundStyle(item.stage == "receive" ? Color.zeniGreen : .white)
                Spacer()
                Text(item.status).font(.caption2.bold())
                    .foregroundStyle(item.status == "FAILED" ? Color.red : item.status == "PENDING" ? Color.orange : Color.zeniGreen)
            }
            if item.status != "FAILED" {
                if let transfers = item.transfers, !transfers.isEmpty {
                    ForEach(Array(transfers.enumerated()), id: \.offset) { _, transfer in
                        VStack(alignment: .leading, spacing: 4) {
                            Text("\(transfer.direction == "in" ? "+" : transfer.direction == "out" ? "−" : "")\(transfer.amount) \(transfer.token)")
                                .font(.subheadline).foregroundStyle(transfer.direction == "in" ? Color.zeniGreen : .white)
                            if let address = transfer.counterparty {
                                Text("\(transfer.direction == "in" ? "From" : "To"): \(address.prefix(10))…\(address.suffix(6))")
                                    .font(.system(.caption2, design: .monospaced)).foregroundStyle(Color.zeniMuted)
                            }
                        }
                    }
                } else {
                    if let amount = item.amountIn, let token = item.tokenIn { Text("\(amount) \(token)").font(.subheadline) }
                    if let output = item.amountOut { Text("Received: \(output) \(item.tokenOut ?? "")").font(.caption) }
                }
            }
            HStack {
                Text(item.source == "chain" || item.source == "merged" ? "On chain" : "Saved in Zeni")
                Text(Date(timeIntervalSince1970: item.timestamp / 1000), style: .date)
                Text(Date(timeIntervalSince1970: item.timestamp / 1000), style: .time)
            }.font(.caption2).foregroundStyle(Color.zeniMuted)
            if item.stage != "receive", let fee = item.gasCost, !fee.isEmpty {
                Text("Network fees: \(fee)").font(.caption)
            }
            if let error = item.error { TransactionErrorView(message: error) }
            if item.hasPrivateNote == true {
                Button {
                    let request = UUID(), account = state.activeAccount?.evmAddress
                    noteRequest = request; loadingNote = true; noteError = nil
                    Task {
                        defer { if noteRequest == request { loadingNote = false } }
                        do {
                            let text = try await state.openPaymentNote(item.hash)
                            guard request == noteRequest, account == state.activeAccount?.evmAddress, phase != .background else { return }
                            note = text
                        } catch { if noteRequest == request { noteError = error.localizedDescription } }
                    }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "envelope.fill")
                            .font(.title3).foregroundStyle(Color.zeniAccent)
                            .frame(width: 40, height: 40).background(Color.zeniAccent.opacity(0.12), in: Circle()).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Sealed note").font(.subheadline.bold())
                            Text(loadingNote ? "Unlocking…" : noteError == nil ? "Unlock to read" : "Tap to retry").font(.caption).foregroundStyle(Color.zeniMuted)
                        }
                        Spacer()
                        if loadingNote { ProgressView() }
                        else { Image(systemName: "chevron.right").font(.caption).accessibilityHidden(true) }
                    }
                    .padding(14).foregroundStyle(.white)
                    .background(Color.zeniSheet, in: RoundedRectangle(cornerRadius: 14))
                    .overlay { RoundedRectangle(cornerRadius: 14).stroke(Color.zeniAccent.opacity(0.35)) }
                }.buttonStyle(.plain).disabled(loadingNote)
                    .accessibilityHint("Authenticates to decrypt this note on your iPhone.")
                if let noteError { Text(noteError).font(.caption) }
            }
            Text(item.hash).font(.system(.caption2, design: .monospaced)).textSelection(.enabled)
            TransactionExplorerLink(state: state, hash: item.hash)
        }.padding(16).transactionCard()
        .sheet(isPresented: Binding(get: { note != nil }, set: { if !$0 { clearNote() } })) {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Label("Private note", systemImage: "envelope.open").font(.headline)
                    Spacer()
                    Button("Done") { clearNote() }
                }
                if let sender = item.transfers?.first(where: { $0.direction == "in" })?.counterparty {
                    Text("From \(sender.prefix(10))…\(sender.suffix(6))").font(.caption.monospaced()).foregroundStyle(.secondary)
                }
                Divider()
                ScrollView {
                    if phase == .active, let note {
                        Text(verbatim: note).font(.system(.title3, design: .serif)).lineSpacing(5)
                            .frame(maxWidth: .infinity, alignment: .leading).privacySensitive()
                    }
                }
            }.padding(24).padding(.top, 8)
            .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
        }
        .onDisappear { clearNote() }
        .onChange(of: state.activeAccount?.evmAddress) { clearNote() }
        .onChange(of: phase) { if phase == .background { clearNote() } }
    }

    private func clearNote() {
        noteRequest = UUID(); note = nil; loadingNote = false; noteError = nil
    }
}

private struct PrivateNotesSetupView: View {
    let state: AppState
    @State private var review: PrivateNoteSetup?
    @State private var working = false
    @State private var error: String?
    var body: some View {
        let ready = review?.registered == true
        let tint = ready ? Color.zeniGreen : Color.zeniAccent
        return VStack(alignment: .leading, spacing: 14) {
            Image(systemName: ready ? "envelope.open.fill" : "envelope.fill")
                .font(.title2).foregroundStyle(tint).frame(width: 48, height: 48)
                .background(tint.opacity(0.14), in: RoundedRectangle(cornerRadius: 14)).accessibilityHidden(true)
            Text("Private payment notes").font(.title3.bold())
            if ready {
                Label("Ready to receive", systemImage: "checkmark.circle.fill").font(.subheadline.bold()).foregroundStyle(tint)
                Text("Share your native address above. When a payment has a note, open it in Activity.")
                    .font(.subheadline).foregroundStyle(Color.zeniMuted)
            }
            else {
                if let fee = review?.maxFee, review?.id != nil {
                    Text("Register your public encryption key to receive sealed notes.").font(.subheadline).foregroundStyle(Color.zeniMuted)
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Maximum setup fee").font(.caption).foregroundStyle(Color.zeniMuted)
                        Text("\(fee) QOR").font(.title3.bold())
                        Text(review?.registrationRequired == true ? "Covers two setup transactions." : "One setup transaction.").font(.footnote)
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(12).zeniSurface(.zeniSheet, radius: 12)
                } else {
                    Text("Receive notes and Split receipts encrypted for your wallet. Checking setup doesn’t spend QOR.")
                        .font(.subheadline).foregroundStyle(Color.zeniMuted)
                }
                TransactionPrimaryButton(title: review?.id == nil ? (working ? "Checking setup…" : "Check setup") : (working ? "Enabling notes…" : "Confirm & enable notes"), isWorking: working) {
                    working = true; error = nil
                    Task {
                        defer { working = false }
                        do {
                            if let id = review?.id {
                                _ = try await state.registerPrivateNotes(id)
                                review = PrivateNoteSetup(registered: true, id: nil, maxFee: nil, registrationRequired: nil)
                            } else { review = try await state.reviewPrivateNotes() }
                        } catch { review = nil; self.error = error.localizedDescription }
                    }
                }.disabled(working)
            }
            if let error {
                TransactionErrorView(message: error)
                if error.localizedCaseInsensitiveContains("insufficient") {
                    Link("Get testnet QOR", destination: URL(string: "https://dashboard.qorechain.io/faucet")!).buttonStyle(.bordered)
                }
            }
        }.padding(16).transactionCard()
    }
}

private struct SplitBillForm: View {
    let state: AppState
    @State private var opening = false
    @State private var title = ""
    @State private var details = ""
    @State private var total = ""
    @State private var participants: [AppState.HandleRecipient] = []
    @State private var entry = ""
    @State private var candidate: AppState.HandleRecipient?
    @State private var link = ""
    @State private var linkOnly = false
    @State private var history: [SplitHistoryEntry]?
    @State private var working = false
    @State private var shares: [SplitShare] = []
    @State private var receipt: SplitReceipt?
    @State private var quote: TransferQuote?
    @State private var result: TransactionResult?
    @State private var error: String?
    @State private var previouslyPaid = false
    @Environment(\.scenePhase) private var phase
    private var draft: [String: Any] {
        let organizer = state.activeAccount?.cosmosAddress ?? ""
        return ["title": title, "breakdown": details, "total": total, "organizer": organizer, "participants": [organizer] + participants.map(\.address)]
    }
    private func addParticipant() async throws {
        guard participants.count < 15 else { throw WalletEngineError.message("A bill can have up to 16 people including you.") }
        let person: AppState.HandleRecipient
        if let candidate { person = candidate } else { person = try await state.resolveHandle(entry, forSplit: true) }
        guard person.address != state.activeAccount?.cosmosAddress else { throw WalletEngineError.message("You’re already included.") }
        guard !participants.contains(where: { $0.address == person.address }) else { throw WalletEngineError.message("Already added to this bill.") }
        if !person.handle.isEmpty {
            guard candidate != nil else { candidate = person; return }
            UserDefaults.standard.set(person.address, forKey: "zeni.qorex.diana." + person.handle)
        }
        participants.append(person); entry = ""; candidate = nil
    }
    private func perform(_ action: @escaping () async throws -> Void) {
        guard !working else { return }
        working = true; error = nil
        Task { defer { working = false }; do { try await action() } catch { self.error = error.localizedDescription } }
    }
    private func marker(_ r: SplitReceipt) -> String { "zeni.split.paid.\(r.payer).\(r.recipient).\(r.splitId)" }
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Picker("Split", selection: $opening) { Text("Create bill").tag(false); Text("Open request").tag(true) }.pickerStyle(.segmented)
            if !opening {
                if shares.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Label("BILL TOTAL", systemImage: "receipt").font(.caption.bold()).foregroundStyle(Color.zeniMuted)
                        HStack(alignment: .firstTextBaseline) {
                            TextField("0.00", text: $total).keyboardType(.decimalPad)
                                .font(.system(.largeTitle, design: .rounded).weight(.semibold)).accessibilityLabel("Total amount")
                            Text("QOR").font(.headline).foregroundStyle(Color.zeniAccent)
                        }
                        Divider()
                        TextField("What was it for?", text: $title).accessibilityLabel("Bill title")
                    }.padding(18).transactionCard()
                    VStack(alignment: .leading, spacing: 10) {
                        Label("People · \(participants.count + 1)", systemImage: "person.2").font(.headline)
                        if let me = state.activeAccount?.cosmosAddress {
                            LabeledContent("You", value: "\(me.prefix(8))…\(me.suffix(6))").font(.subheadline)
                        }
                        HStack {
                            TextField("Address or Zeni ID", text: $entry).textInputAutocapitalization(.never).autocorrectionDisabled()
                                .onChange(of: entry) { candidate = nil; error = nil }
                            Button("Add") { perform { try await addParticipant() } }
                                .buttonStyle(.bordered).disabled(entry.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || candidate != nil)
                        }
                        if let candidate {
                            Text(candidate.handle).bold()
                            Text(candidate.address).font(.caption.monospaced()).textSelection(.enabled)
                            if let old = UserDefaults.standard.string(forKey: "zeni.qorex.diana." + candidate.handle), old != candidate.address {
                                Text("Address changed from \(old). Check with your friend.").font(.caption).foregroundStyle(.orange)
                            }
                            Button { perform { try await addParticipant() } } label: {
                                Label("Confirm address", systemImage: "person.badge.plus")
                            }.buttonStyle(ZeniPrimaryButtonStyle())
                        }
                        ForEach(participants, id: \.address) { person in
                            Divider()
                            HStack {
                                VStack(alignment: .leading) {
                                    if !person.handle.isEmpty { Text(person.handle).bold() }
                                    Text("\(person.address.prefix(8))…\(person.address.suffix(6))").font(.caption.monospaced()).accessibilityLabel(person.address)
                                }
                                Spacer()
                                Button { participants.removeAll { $0.address == person.address } } label: {
                                    Image(systemName: "minus.circle")
                                }.accessibilityLabel("Remove \(person.handle.isEmpty ? person.address : person.handle)")
                            }
                        }
                    }.padding(16).transactionCard()
                    DisclosureGroup("Receipt options") {
                        TextField("Private note", text: $details, axis: .vertical)
                        Toggle("Only create shareable links", isOn: $linkOnly)
                    }.font(.subheadline).padding(.horizontal, 4)
                    Button("Review shares") { perform { shares = try await state.splitShares(draft) } }
                        .buttonStyle(ZeniPrimaryButtonStyle()).disabled(total.isEmpty || title.isEmpty || participants.isEmpty || !entry.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                } else {
                    Text(shares.first?.url == nil ? "Review the split" : shares.allSatisfy { $0.delivered == true } ? "Delivered to Split history" : "Share these links instead").font(.title2.bold())
                    LabeledContent(title, value: "\(total) QOR").font(.headline)
                    if !details.isEmpty { Text(details).font(.subheadline).foregroundStyle(Color.zeniMuted).privacySensitive() }
                    ForEach(shares) { share in
                        VStack(alignment: .leading) {
                            Text(share.payer == state.activeAccount?.cosmosAddress ? "You · \(share.amount) QOR" : "\(share.amount) QOR").bold()
                            Text(share.payer).font(.caption.monospaced())
                            if let url = share.url { ShareLink(item: url) { Label("Share payment link", systemImage: "square.and.arrow.up") } }
                        }.padding(12).transactionCard()
                    }
                    if shares.first?.url == nil {
                        Button(linkOnly ? "Sign & create links" : "Send requests") { perform { shares = try await state.createSplit(draft, short: false, inbox: !linkOnly) } }
                            .buttonStyle(ZeniPrimaryButtonStyle())
                    }
                    Button("Edit bill") { shares = [] }
                }
            } else if let result { TransactionResultView(state: state, result: result) }
            else if let receipt {
                VStack(alignment: .leading, spacing: 12) {
                    Label("Verified receipt", systemImage: "checkmark.seal.fill").font(.caption.bold()).foregroundStyle(Color.zeniGreen)
                    Text(verbatim: receipt.title).font(.title2.bold())
                    Divider()
                    Text("Your share").font(.caption).foregroundStyle(Color.zeniMuted)
                    Text("\(receipt.amount) QOR").font(.system(.largeTitle, design: .rounded).weight(.semibold))
                    Text("\(receipt.total) QOR split between \(receipt.count) people").font(.subheadline).foregroundStyle(Color.zeniMuted)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(20).transactionCard()
                VStack(alignment: .leading, spacing: 8) {
                    Label("Pay to", systemImage: "wallet.pass").font(.subheadline.bold())
                    Text(verbatim: receipt.recipient).font(.footnote.monospaced()).textSelection(.enabled)
                    if !receipt.breakdown.isEmpty {
                        Divider()
                        DisclosureGroup("Receipt details") {
                            Text(verbatim: receipt.breakdown).frame(maxWidth: .infinity, alignment: .leading).privacySensitive()
                        }.font(.subheadline)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading).padding(16).transactionCard()
                if previouslyPaid { Text("This request was already submitted on this device. Check Activity before sending again.") }
                else if let quote {
                    TransferReview(quote: quote)
                    QuoteConfirmButton(expiration: quote.expiration, title: "Authorize & settle", isWorking: working) {
                        perform {
                            let key = marker(receipt)
                            guard !UserDefaults.standard.bool(forKey: key) else { previouslyPaid = true; return }
                            result = try await state.execute(quoteID: quote.id, isSwap: false)
                            if result?.stage == "transfer", result?.status != "FAILED" { UserDefaults.standard.set(true, forKey: key) }
                            self.quote = nil
                        }
                    }
                    Button("Refresh fee review") { self.quote = nil }.buttonStyle(.bordered)
                } else {
                    Button("Review payment fee") { perform { quote = try await state.prepareTransfer(recipient: receipt.recipient, amount: receipt.amount, token: "QOR") } }.buttonStyle(ZeniPrimaryButtonStyle())
                }
                Button { self.receipt = nil; quote = nil; link = ""; error = nil } label: {
                    Text("Open another request").frame(maxWidth: .infinity, minHeight: 36)
                }.buttonStyle(.bordered)
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    Image(systemName: "envelope.fill").font(.title2).foregroundStyle(Color.zeniAccent)
                        .frame(width: 52, height: 52).background(Color.zeniAccent.opacity(0.14), in: RoundedRectangle(cornerRadius: 15)).accessibilityHidden(true)
                    Text("Open a private receipt").font(.title2.bold())
                    Text("Paste your Split link. Opening it won’t send QOR.").font(.subheadline).foregroundStyle(Color.zeniMuted)
                    TextField("Paste payment link", text: $link, axis: .vertical).lineLimit(2...3).font(.footnote.monospaced()).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding(12).zeniSurface(.zeniSheet, radius: 12)
                }.padding(16).transactionCard()
                Button("Verify & open receipt") { perform {
                    let r = try await state.openSplit(link.trimmingCharacters(in: .whitespacesAndNewlines))
                    previouslyPaid = UserDefaults.standard.bool(forKey: marker(r)); receipt = r
                } }.buttonStyle(ZeniPrimaryButtonStyle()).disabled(link.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            Divider()
            HStack {
                Text("Split history").font(.headline)
                Spacer()
                Button(history == nil ? "Unlock history" : "Refresh") { perform { history = try await state.splitHistory() } }
                    .buttonStyle(.bordered)
            }
            if let history {
                if history.isEmpty { Text("No recent requests.").foregroundStyle(Color.zeniMuted) }
                ForEach(history) { row in
                    let incoming = row.payer == state.activeAccount?.cosmosAddress
                    let peer = incoming ? row.sender : row.payer
                    HStack {
                        VStack(alignment: .leading) {
                            Text(incoming ? "Received request" : "Sent request").font(.caption)
                            Text("\(row.amount) QOR").bold()
                            Text("\(peer.prefix(8))…\(peer.suffix(6))").font(.caption.monospaced())
                        }
                        Spacer()
                        if incoming { Button("Open receipt") { perform {
                            let r = try await state.openSplit(row.url)
                            previouslyPaid = UserDefaults.standard.bool(forKey: marker(r)); result = nil; quote = nil; receipt = r; opening = true
                        } }.buttonStyle(.borderedProminent) }
                    }.padding(12).transactionCard()
                }
            }
            if let error { TransactionErrorView(message: error) }
            if working { ProgressView() }
        }.textFieldStyle(.plain).disabled(working)
        .onChange(of: phase) { if phase == .background { receipt = nil; quote = nil; title = ""; details = ""; shares = []; history = nil } }
    }
}

private struct TransactionTokenMenu: View {
    let tokens: [TokenItem]
    @Binding var symbol: String
    var excludedSymbol: String? = nil
    var expanded = false

    var body: some View {
        Menu {
            ForEach(tokens) { token in
                Button {
                    symbol = token.symbol
                } label: {
                    Label(token.symbol + " · " + token.name,
                          systemImage: symbol == token.symbol ? "checkmark.circle.fill" : "circle")
                }.disabled(token.symbol == excludedSymbol)
            }
        } label: {
            HStack(spacing: 8) {
                ZeniTokenIcon(symbol: symbol, size: expanded ? 32 : 24)
                VStack(alignment: .leading, spacing: 3) {
                    Text(symbol).font(.subheadline.bold())
                    if expanded {
                        Text(tokens.first(where: { $0.symbol == symbol })?.name ?? symbol)
                            .font(.caption2).foregroundStyle(Color.zeniMuted)
                    }
                }
                if expanded { Spacer(minLength: 8) }
                Image(systemName: "chevron.down").font(.caption2).foregroundStyle(Color.zeniMuted)
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 12).padding(.vertical, 10)
            .zeniSurface(expanded ? .black : .zeniCard)
        }.accessibilityLabel("Select token, " + symbol)
    }
}

private struct TransactionAssetPicker: View {
    let title: LocalizedStringKey
    let tokens: [TokenItem]
    @Binding var symbol: String
    var excludedSymbol: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.caption).foregroundStyle(Color.zeniMuted)
            TransactionTokenMenu(tokens: tokens, symbol: $symbol, excludedSymbol: excludedSymbol, expanded: true)
        }
    }
}

private struct SwapAssetCard: View {
    let title: LocalizedStringKey
    let tokens: [TokenItem]
    @Binding var symbol: String
    let excludedSymbol: String
    @Binding var amount: String
    let balance: String
    var isOutput = false
    var isQuoting = false
    var maximumDisabled = false
    var maximum: (() -> Void)? = nil
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(title)
                Spacer(minLength: 8)
                Text("Balance: " + balance).multilineTextAlignment(.trailing)
                if let maximum {
                    Button("MAX", action: maximum).fontWeight(.semibold)
                        .foregroundStyle(Color.zeniAccent).disabled(maximumDisabled)
                        .padding(.vertical, 8)
                }
            }.font(.caption).foregroundStyle(Color.zeniMuted)
            let layout = dynamicTypeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12)) : AnyLayout(HStackLayout(spacing: 12))
            layout {
                if isOutput {
                    HStack {
                        Text(amount).fixedSize(horizontal: false, vertical: true)
                        if isQuoting { ProgressView() }
                    }
                    .font(.system(.title2, design: .monospaced).bold())
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityLabel("Estimated output " + amount + " " + symbol)
                } else {
                    TextField("0.00", text: $amount).keyboardType(.decimalPad)
                        .font(.system(.title2, design: .monospaced).bold())
                        .accessibilityLabel("Amount to swap")
                }
                TransactionTokenMenu(tokens: tokens, symbol: $symbol, excludedSymbol: excludedSymbol)
            }
        }.padding(16).zeniSurface(.black)
    }
}

private struct TransactionAmountField: View {
    @Binding var amount: String
    let symbol: String

    var body: some View {
        HStack {
            TextField("0.00", text: $amount).keyboardType(.decimalPad)
                .font(.system(.title3, design: .monospaced)).accessibilityLabel("Amount")
            Text(symbol).font(.subheadline)
        }.padding(16).zeniSurface(.black, radius: 12)
    }
}

private struct TransactionDetail: View {
    let title: LocalizedStringKey
    let value: String

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack {
                Text(title).foregroundStyle(Color.zeniMuted)
                Spacer(minLength: 16)
                Text(value)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(title).foregroundStyle(Color.zeniMuted)
                Text(value)
            }
        }.font(.caption)
    }
}

private struct TransactionPrimaryButton: View {
    let title: LocalizedStringKey
    let isWorking: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack {
                if isWorking { ProgressView().tint(.white) }
                else { Image(systemName: "checkmark.shield") }
                Text(title)
            }.frame(maxWidth: .infinity, minHeight: 44)
        }.buttonStyle(ZeniPrimaryButtonStyle())
    }
}

private struct TransactionErrorView: View {
    let message: String
    var body: some View {
        Text(message).font(.caption).foregroundStyle(.red)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14).transactionCard()
    }
}

private extension View {
    func transactionCard() -> some View {
        background(Color.zeniCard, in: RoundedRectangle(cornerRadius: 16))
            .overlay { RoundedRectangle(cornerRadius: 16).stroke(Color.zeniBorder, lineWidth: 1) }
    }
}

#Preview("Wallet access") {
    WalletTransactionSheet(state: AppState(), destination: .wallet)
}

#Preview("Swap review") {
    ScrollView {
        SwapReview(quote: SwapQuote(
            id: "preview", tokenIn: "QOR", tokenOut: "fUSD", poolId: "2",
            amountIn: "1.0", amountOut: "0.081062", minAmountOut: "0.080656",
            swapFee: "0.003", impactBps: 2, slippageBps: 50, registrationRequired: true,
            maxNetworkFee: "0.18", expiresAt: Date.now.addingTimeInterval(120).timeIntervalSince1970 * 1000
        )).padding(20)
    }
    .background(Color.zeniBackground)
    .preferredColorScheme(.dark)
}

#Preview("Estimated USD balance") {
    WalletBalanceHero(balance: "$123,456.79", hasLoadedBalances: true, isRefreshing: false)
        .padding(20)
        .background(Color.zeniBackground)
        .foregroundStyle(.white)
        .preferredColorScheme(.dark)
}

#Preview("Home") {
    PortfolioView(state: AppState())
}

#Preview("Swap") {
    VStack(spacing: 0) {
        TransactionSheetHeader(destination: .swap) {}
        ScrollView { SwapForm(state: AppState()).padding(20) }
    }
    .background(Color.zeniSheet).tint(.zeniAccent).preferredColorScheme(.dark)
}

#Preview("Send") {
    VStack(spacing: 0) {
        TransactionSheetHeader(destination: .send) {}
        ScrollView { TransferForm(state: AppState()).padding(20) }
    }
    .background(Color.zeniSheet).tint(.zeniAccent).preferredColorScheme(.dark)
}

#Preview("Receive") {
    ScrollView {
        ReceiveAssetsView(evmAddress: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
                          cosmosAddress: "qor17w0adeg64ky0daxwd2ugyuneellmjgnxf70wvl").padding(20)
    }
    .background(Color.zeniSheet).preferredColorScheme(.dark)
}
