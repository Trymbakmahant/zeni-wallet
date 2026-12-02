import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, NotebookPen } from 'lucide-react';
import './components/wallet-hero.css';
import './presentation.css';

const slides = [
  { id: 'wallet', words: ['New', 'in Zeni'], title: 'You’ve seen the wallets. Here’s what’s new.',
    copy: 'I’ve already shown the Chrome extension and iPhone app on my Twitter. Today: one payment from two sides, a name instead of an address, and dinner split three ways.',
    screen: 'Feature film', featured: 'One dinner.', label: 'Today’s walkthrough', rows: [['01 / Payment', 'A sealed note'], ['02 / Identity', 'A .zeni name'], ['03 / Split', 'Three shares']],
    note: 'Cut briefly to your Twitter profile and the two earlier demo posts, then back to this deck. Say: “Today I want to show you one payment from two sides: what everyone sees, and what only the recipient can read.”' },
  { id: 'receive', words: ['Enable', 'Notes'], title: 'First, give friends a way to seal a note for you.',
    copy: 'On the receiving iPhone, open Receive and enable private notes. The public encryption key gets registered on QoreChain. The key that opens the envelope stays on the device.',
    screen: 'iPhone · Receive', featured: 'Private notes', label: 'Recipient setup', rows: [['Check setup', 'Review network fee'], ['Enable', 'Register public key'], ['Encryption', 'ML-KEM-1024']],
    note: 'Start on the receiving iPhone. Tap Receive, check setup, review the fee, and confirm. If already enabled, show the registered status rather than registering again.' },
  { id: 'send', words: ['Seal', 'Send'], title: 'Twelve QOR, with a note for one person.',
    copy: 'In Chrome, send 12 QOR to the iPhone wallet and add “Dinner at the harbor.” Zeni encrypts the note locally and checks that the encrypted envelope can be retrieved before sending the payment.',
    screen: 'Chrome · Send', featured: '12 QOR', label: 'From the sender’s wallet', rows: [['Private note', 'Dinner at the harbor.'], ['Encryption', 'AES-256-GCM'], ['Envelope signature', 'ML-DSA-87']],
    note: 'Switch to a different account in Chrome. Show the note as you type it, then review and authorize. Say: “If the envelope delivery check fails, Zeni stops before sending the payment.”' },
  { id: 'explorer', words: ['Public', 'View'], title: 'The explorer sees the transfer, not the dinner note.',
    copy: 'The sender, recipient, and amount are public. The memo holds a fingerprint of the encrypted envelope—not the message or the key.',
    screen: 'Explorer · Public', featured: '12 QOR', label: 'Same payment / public view', rows: [['From → To', 'Wallet addresses'], ['Memo (abbreviated)', 'zeni:note:relay1:0x…'], ['Note text', 'Not on-chain']],
    note: 'Open the payment transaction, not key registration. Pause on the amount and memo. If the explorer hides Memo, use the Diana transaction JSON and show tx.body.memo. Leave the real hash visible for the cut back to Activity.' },
  { id: 'notes', words: ['Private', 'View'], title: 'Same transaction. Different view.',
    copy: 'On the recipient’s iPhone, open the same transfer in Activity. Tap Sealed note and authenticate. Now the message appears.',
    screen: 'iPhone · Activity', featured: '“Dinner at the harbor.”', label: 'Same payment / recipient view', rows: [['Received', '12 QOR'], ['Sealed note', 'Unlock to read'], ['Read on', 'Recipient’s device']],
    note: 'Hold on the sealed envelope before you unlock. Then let the message sit on screen for a beat. In the edit, put this shot beside the explorer: same amount, same transaction, but only one view reveals the note.' },
  { id: 'claim', words: ['Claim', 'ID'], title: 'Next time, skip copying the wallet address.',
    copy: 'On the receiving phone, choose Claim your Zeni ID from Home. Pick a name, review the receiving wallet and maximum fee, then authorize the mint.',
    screen: 'iPhone · Zeni ID', featured: 'ravi.zeni', label: 'Example name', rows: [['01', 'Choose a name'], ['02', 'Review wallet & fee'], ['03', 'Authorize mint']],
    note: 'Use an account without a Zeni ID and an available name. Ravi is the example in this deck; use your actual minted name in the recording. Wait for confirmation before trying to resolve it.' },
  { id: 'pay-by-name', words: ['Pay', 'by ID'], title: 'Type a name. Check the wallet it points to.',
    copy: 'Back in Chrome, enter the confirmed Zeni ID in Send. Zeni resolves its current owner and shows the full address for you to confirm before using it.',
    screen: 'Chrome · Send', featured: 'ravi.zeni', label: 'Find a recipient', rows: [['Look up', 'Current owner'], ['Review', 'Full wallet address'], ['Confirm', 'Use this recipient']],
    note: 'Show the resolved address matching the phone. You can stop at review: there’s no need to send a second payment just to demonstrate name lookup.' },
  { id: 'split', words: ['Split', 'Dinner'], title: 'Thirty QOR. Three people. Ten each.',
    copy: 'You’re included by default. Add two friends by Zeni ID and confirm their addresses. Review all three shares, then send two encrypted requests—none to yourself.',
    screen: 'Zeni Split', featured: '30 QOR', label: 'Dinner for three', rows: [['You', '10 QOR'], ['ravi.zeni', '10 QOR'], ['mira.zeni', '10 QOR']],
    note: 'Create a thirty-QOR dinner, add each friend, and pause on Confirm address. Point out the organizer’s share before tapping Send requests. Signing requests does not send QOR.' },
  { id: 'demo', words: ['Their', 'Share'], title: 'Reading a receipt doesn’t pay it.',
    copy: 'On a friend’s phone, open the encrypted request. They can see the dinner details, their ten-QOR share, and who they’re paying. Reviewing the fee and authorizing payment are separate steps.',
    screen: 'iPhone · Receipt', featured: '10 QOR', label: 'Your share', rows: [['Dinner total', '30 QOR'], ['Receipt', 'Verified in wallet'], ['Next step', 'Review payment fee']],
    note: 'Open from Split history if delivery is enabled on the demo relay; otherwise open the encrypted link inside Zeni. End on the fee review: “A name your friends can remember. A payment the chain can verify. And a note that stays between you.”' },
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
    <header className="deck-bar"><a href="/">Zeni Wallet <span>/ Home</span></a><span>Feature walkthrough · Diana testnet</span></header>
    <div className="wallet-stage deck-stage">
      <div className="wallet-words" key={slide.id} aria-hidden="true"><span>{slide.words[0]}</span><span>{slide.words[1]}</span></div>
      <figure className="wallet-handset" aria-label={`Illustrative ${slide.screen} screen`}>
        {['send','explorer','pay-by-name'].includes(slide.id)
          ? <div className="deck-windowbar" aria-hidden="true"><span>● ● ●</span>{slide.id === 'explorer' ? 'Explorer' : 'Chrome'}</div>
          : <div className="wallet-hardware" aria-hidden="true"><span>9:41</span><i /><span>▰</span></div>}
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
