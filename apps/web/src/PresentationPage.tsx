import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, NotebookPen } from 'lucide-react';
import './components/wallet-hero.css';
import './presentation.css';

const slides = [
  { id: 'wallet', words: ['Zeni', 'Wallet'], title: 'A wallet for QoreChain, on iPhone and Chrome.',
    copy: 'Hold your own keys, pay a friend, swap tokens, or connect to an app. Zeni handles the chain’s post-quantum signing steps inside the wallet.',
    screen: 'My wallet', featured: '100 QOR', label: 'Diana testnet balance', rows: [['Send', '4 assets'], ['Swap', 'Native AMM'], ['Split', 'Private receipts']],
    note: 'Start with the everyday actions. This is a self-custody testnet wallet, not an exchange. The iOS app keeps wallet material in biometric-protected Keychain storage; the extension uses a password-encrypted local vault.' },
  { id: 'signing', words: ['Two', 'Keys'], title: 'One native payment. Two kinds of signature.',
    copy: 'Zeni signs native transfers and swaps with both secp256k1 and ML-DSA-87. The first is a classical signature; the second is a post-quantum signature. Neither hides the payment.',
    screen: 'Authorize', featured: '12 QOR', label: 'Native payment', rows: [['Classical key', 'secp256k1'], ['Post-quantum key', 'ML-DSA-87'], ['First use', 'Register key']],
    note: 'First-time PQ key registration is a separate, classical-signed transaction with proof of possession. Don’t call every wallet action hybrid signed: personal_sign is classical, and EVM contract transactions have a different authorization flow.' },
  { id: 'notes', words: ['Seal', 'Notes'], title: 'The payment is public. The dinner note isn’t.',
    copy: 'ML-KEM-1024 establishes a secret using the recipient’s registered public key. AES-256-GCM encrypts the note on the sender’s device, and ML-DSA-87 authenticates who wrote it.',
    screen: 'Payment note', featured: '“Dinner for two.”', label: 'Recipient view', rows: [['Amount & addresses', 'Public'], ['Note text', 'Encrypted'], ['On-chain memo', 'Fingerprint']],
    note: 'The wallet uploads ciphertext to the relay and verifies it can read the same packet back before broadcasting. A failed delivery check stops the payment. The recipient opens the note in Activity; a relay outage after confirmation means retry the note, not the payment.' },
  { id: 'split', words: ['Split', 'Bills'], title: 'One bill, a private receipt for each friend.',
    copy: 'Enter the total and participants. Each person gets a signed request encrypted for their wallet. They can read their share before choosing whether to settle in QOR.',
    screen: 'Friday dinner', featured: '36 QOR', label: 'Split equally', rows: [['Mira', '12 QOR'], ['Sam', '12 QOR'], ['Jo', '12 QOR']],
    note: 'Show Mira opening her link. Her wallet checks the signature, participant, and amount before it can settle. Opening the request does not move money. The receipt can travel inside the link itself or through an optional short relay link.' },
  { id: 'assets', words: ['Move', 'Tokens'], title: 'Spend from the same balances you swap.',
    copy: 'Send QOR, fUSD, fETH, or fBTC from your spendable Diana bank balance. For a swap, review the quote, price impact, and minimum output before signing. Network fees are paid in QOR.',
    screen: 'Swap review', featured: '1 QOR', label: 'Illustrative swap input', rows: [['Receive asset', 'fUSD'], ['Route', 'Native AMM'], ['Price protection', 'Minimum out']],
    note: 'Explain the distinction between a displayed estimate and the minimum the transaction must deliver. The wallet enforces that minimum; it does not promise the illustrative price on this slide.' },
  { id: 'connect', words: ['Link', 'Apps'], title: 'The website asks. The wallet signs.',
    copy: 'Connect a website directly to the Chrome extension, or pair an iPhone with an encrypted QR session through Zeni Connect. Review the requesting site and its action inside the wallet.',
    screen: 'App request', featured: 'Connect?', label: 'Review before sharing', rows: [['Origin', 'Example app'], ['Request', 'Public address'], ['Private keys', 'Stay local']],
    note: 'For an extension EVM contract call, the PQ authorization window is hybrid signed. The EVM transaction itself uses secp256k1. Mobile QR pairing is Zeni Connect, not WalletConnect.' },
  { id: 'demo', words: ['Try', 'Zeni'], title: 'Show the payment. Then show what the explorer can’t.',
    copy: 'Start with a split, open one participant’s receipt, and review the QOR payment. Finish in Activity: the public transaction and the private reason for paying tell different parts of the story.',
    screen: 'Demo guide', featured: 'Your turn.', label: 'Diana testnet', rows: [['01', 'Create a split'], ['02', 'Review a share'], ['03', 'Inspect Activity']],
    note: 'For a live settlement, use funded Diana test wallets with private notes enabled. For a no-funds walkthrough, use the interactive landing-page previews. This presentation itself never connects a wallet or signs a transaction.' },
] as const;

function fromHash() {
  return Math.max(0, slides.findIndex(s => `#${s.id}` === window.location.hash));
}

export function PresentationPage() {
  const [index, setIndex] = useState(fromHash);
  const [notes, setNotes] = useState(false);
  const slide = slides[index];
  useEffect(() => {
    const sync = () => setIndex(fromHash());
    const key = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.target instanceof HTMLSelectElement) return;
      const current = fromHash();
      const next = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: slides.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      if (slides[next]) window.location.hash = slides[next].id;
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('keydown', key); };
  }, []);
  useEffect(() => { document.title = `${slide.title} | Zeni presentation`; }, [slide]);
  return <main className="zeni-deck">
    <header className="deck-bar"><a href="/">Zeni Wallet <span>/ Home</span></a><span>Product presentation · Diana testnet</span></header>
    <div className="wallet-stage deck-stage">
      <div className="wallet-words" key={slide.id} aria-hidden="true"><span>{slide.words[0]}</span><span>{slide.words[1]}</span></div>
      <figure className="wallet-handset" aria-label={`Illustrative ${slide.screen} screen`}>
        <div className="wallet-hardware" aria-hidden="true"><span>9:41</span><i /><span>▰</span></div>
        <div className="deck-screen" key={index}>
          <small>ZENI / {slide.screen.toUpperCase()}</small>
          <div className="deck-feature"><span>{slide.label}</span><strong>{slide.featured}</strong></div>
          <dl>{slide.rows.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>
        </div>
      </figure>
    </div>
    <section className="deck-script" aria-live="polite" aria-atomic="true">
      <small>CHAPTER 0{index + 1} / 0{slides.length}</small>
      <div><h1>{slide.title}</h1><p>{slide.copy}</p>
        {slide.id === 'demo' && <div className="deck-links"><a href="/split">Open Zeni Split <ArrowUpRight size={15} /></a><a href="/#extension-preview-section">Try the sample wallet</a></div>}
      </div>
    </section>
    <nav className="deck-nav" aria-label="Presentation controls">
      <label><span className="sr-only">Choose a chapter</span><select value={slide.id} onChange={e => { window.location.hash = e.target.value; }}>{slides.map((s,i) => <option key={s.id} value={s.id}>0{i + 1} / {s.words.join(' ')}</option>)}</select></label>
      <button type="button" aria-expanded={notes} aria-controls="speaker-notes" onClick={() => setNotes(v => !v)}><NotebookPen size={15} />Speaker notes</button>
      <div className="deck-arrows">
        <button type="button" aria-label="Previous chapter" disabled={!index} onClick={() => { window.location.hash = slides[index - 1].id; }}><ArrowLeft size={18} /></button>
        <button type="button" aria-label="Next chapter" disabled={index === slides.length - 1} onClick={() => { window.location.hash = slides[index + 1].id; }}><ArrowRight size={18} /></button>
      </div>
    </nav>
    <aside id="speaker-notes" hidden={!notes}><strong>Speaker notes</strong><p>{slide.note}</p></aside>
  </main>;
}
