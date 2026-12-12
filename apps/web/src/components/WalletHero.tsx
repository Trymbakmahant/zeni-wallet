import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowUpRight, Send, Smartphone } from 'lucide-react';
import { Chrome } from './BrandIcons';
import './wallet-hero.css';

const TELEGRAM_COMMUNITY = 'https://t.me/+CFrys5rb5uhlYjFl';

const views = [
  { words: ['Zeni','Wallet'], label: 'Portfolio', amount: 'Your portfolio', tiles: [['QOR','100'],['fUSD','24'],['fETH','0.5']], boxes: [[0,1,76,59],[2,62,47,37],[51,50,49,49]] },
  { words: ['Swap','Tokens'], label: 'Token swap', amount: '1.00 QOR', tiles: [['You pay','1 QOR'],['Receive','0.081 fUSD'],['Route','Native AMM'],['Network','Diana']], boxes: [[0,0,48,48],[50,0,50,48],[0,50,61,50],[63,50,37,50]] },
  { words: ['Split','Bills'], label: 'Friday dinner', amount: '36.00 QOR', tiles: [['Bill total','36 QOR'],['Mira','12 QOR'],['Sam','12 QOR'],['Jo','12 QOR']], boxes: [[0,0,100,48],[0,50,32,50],[34,50,32,50],[68,50,32,50]] },
  { words: ['Seal','Notes'], label: 'Private payment note', amount: '12.00 QOR', tiles: [['Recipient’s note','My share of dinner. Thanks, Mira!'],['Public amount','12 QOR'],['Delivery','Encrypted']], boxes: [[0,0,100,64],[0,66,49,34],[51,66,49,34]] },
] as const;

function PhoneTour() {
  const [index, setIndex] = useState(0);
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    if (reduced || paused) return;
    const timer = window.setInterval(() => { if (!document.hidden) setIndex(i => (i + 1) % views.length); }, 2200);
    return () => window.clearInterval(timer);
  }, [reduced, paused]);
  const view = views[index];
  return <div className="wallet-stage">
    <h1 id="hero-title" className="sr-only">Zeni Wallet for iPhone and Chrome</h1>
    <div className="wallet-words" key={index} aria-hidden="true"><span>{view.words[0]}</span><span>{view.words[1]}</span></div>
    <figure className="wallet-handset" tabIndex={0} aria-label="Illustrative wallet preview. Use arrow keys to explore, or Space to pause and resume."
      onKeyDown={e => {
        if (e.key === ' ') {
          e.preventDefault();
          if (!e.repeat) setPaused(p => !p);
          return;
        }
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        setIndex(i => (i + (e.key === 'ArrowLeft' ? -1 : 1) + views.length) % views.length);
      }}>
    <div className="wallet-hardware" aria-hidden="true"><span>9:41</span><i /><span>▰</span></div>
    <div className="wallet-slide" data-view={index}>
      <small>ZENI / {view.label.toUpperCase()}</small>
      <strong key={view.amount}>{view.amount}</strong>
      <div className="wallet-mosaic">
        {view.tiles.map(([label,value], n) => {
          const [x,y,w,h] = view.boxes[n];
          return <div className="wallet-tile" key={n} style={{'--x':`${x}%`, '--y':`${y}%`, '--w':`${w}%`, '--h':`${h}%`} as CSSProperties}>
            <span aria-hidden="true">{['✳','◒','◇','✦'][n]}</span><div key={label}><small>{label}</small><b>{value}</b></div>
          </div>;
        })}
      </div>
    </div>
    </figure></div>;
}

export function WalletHero({ storeUrl }: { storeUrl: string }) {
  return <section id="hero" className="wallet-poster" aria-labelledby="hero-title">
    <div className="wallet-sheet">
      <div className="wallet-edition"><span>Self-custody on QoreChain</span><span>Diana testnet</span></div>
      <PhoneTour />
      <div className="wallet-colophon">
        <div><h2>A QoreChain wallet for iPhone and Chrome.</h2>
          <p>Send and swap tokens, split bills, and connect to apps. Your keys stay on your device. <a className="underline underline-offset-4" href="/presentation">Explore the Zeni presentation →</a></p></div>
        <div className="wallet-platforms">
          <a className="framer-btn-orange" href={storeUrl} target="_blank" rel="noreferrer"><Chrome size={17} />Add to Chrome</a>
          <a className="wallet-telegram-button" href={TELEGRAM_COMMUNITY} target="_blank" rel="noreferrer"><Send size={15} />Join Telegram</a>
          <a href="https://github.com/Trymbakmahant/zeni-wallet#build-the-ios-app"><Smartphone size={16} />iOS setup <ArrowUpRight size={14} /></a>
        </div>
      </div>
    </div>
  </section>;
}
