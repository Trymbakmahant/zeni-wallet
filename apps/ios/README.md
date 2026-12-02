# Zeni iOS Native App (Swift & SwiftUI)

Zeni is a native, self-custodial iOS wallet application built in Swift 5.10 and SwiftUI for iOS 17+.

## Features
- **Encrypted notes and Zeni Split (0.1.8)**: In **Receive**, check private-note setup and confirm the fee before registration. Attach notes in **Send** and open incoming notes from **Activity** with device authentication. **Home → Split bill** creates participant-specific requests or opens existing web/extension links. Opening a receipt does not pay it: review the fee, then authorize settlement.
- **Biometric Keychain Security**: Master cryptographic entropy protected by Secure Enclave hardware biometrics (`kSecAccessControlBiometryCurrentSet`).
- **Post-Quantum Hybrid Signatures**: Classical `secp256k1` + `ML-DSA-87` (NIST FIPS 204 Dilithium-5).
- **In-Memory Zeroization**: Sensitive buffers wrapped in `SecureData` with immediate zeroing on deallocation.
- **Privacy Snapshot Shield**: Automatic blur overlay when the app is placed in the background or during app-switching.

---

Self-contained Split links work without a relay. For encrypted payment delivery and
optional short links, add `https://ios.zeni-wallet.app` to the note relay's
`ALLOWED_ORIGINS` without removing existing entries. This is the native client's
origin identifier, not a website users visit. Only ciphertext and public metadata
reach the relay. Amounts and addresses remain public; no Supabase credentials belong in iOS.

## How to Run in Xcode

### Method 1: Using the Xcode Project (Recommended)
1. Double-click `apps/ios/Zeni.xcodeproj` or run:
   ```bash
   open apps/ios/Zeni.xcodeproj
   ```
2. In the top toolbar scheme selector, choose **Zeni** and select an iOS Simulator (e.g., **iPhone 16 Pro** or **iPhone 15 Pro**).
3. Press **⌘R** (or click the Play button) to build and run.

### Method 2: Opening the Swift Package
1. In Xcode, select **File → Open...**
2. Navigate to and select the `apps/ios` folder (or `apps/ios/Package.swift`).
3. Xcode will automatically resolve the Swift Package targets.

### Testing Biometrics in the iOS Simulator
To test Face ID in the iOS Simulator:
1. Open the Simulator menu: **Features → Face ID → Enrolled** (to simulate registered Face ID).
2. When prompted for Face ID inside the app, select **Features → Face ID → Matching Face**.


## Checking the account and Activity update

1. Build the **Zeni** scheme using **⌘R**. Tap the account name at the top left, then **Add account** and authenticate to create Account 2. Repeat for Account 3; switching back must restore the corresponding balances and history. Account selection survives restarting the app.
2. Receive testnet QOR at the selected account from another wallet. Open **Activity** or pull to refresh: the confirmed indexed transfer should appear as **Received**, even though Zeni did not send it. Check its explorer link. Use **Load older activity** when available; disconnect networking and refresh to check the cached-history error state.
3. Switch accounts and reconnect any dApp. Review a transfer from the new account; the first transfer may require PQC registration and testnet QOR for fees. Device authentication is requested when signing. Each account has its own PQC key registration.
4. Press **⌘U** to run the deterministic simulator test suite. Tests use public fixtures and mock chain responses, not live broadcasts. Actual Keychain authentication and funded testnet transfers should be checked on your device.

See [WalletEngine/README.md](WalletEngine/README.md) for history coverage, persistence, and rebuilding the engine. The checked-in `WalletEngine.html` is already rebuilt; Xcode does not require Node to run it.
