import { ScrollMotionProvider, ScrollScene } from './components/ScrollScene';
import { WalletHero } from './components/WalletHero';
import { WalletComparison } from './components/WalletComparison';
import { ExtensionShowcase } from './components/ExtensionShowcase';
import { SecurityJourney, InstallSection } from './components/LandingJourney';
import { Chrome } from './components/BrandIcons';
import { ConnectShowcase } from './docs/ConnectShowcase';
import { CONNECT_DEMO } from './docs/content';
import './docs/connect-landing.css';
import './landing-theme.css';
import React, { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ScrollProgress } from "./components/Motion";
import { Menu, X } from "lucide-react";

const CHROME_WEB_STORE = "https://chromewebstore.google.com/detail/zeni-wallet-%E2%80%94-qorechain-t/aobipbcjmngbpdhocfdgbcpgfdphlikc";
function Logo({ small = false }: { small?: boolean }) {
  return <span className={`zeni-logo ${small ? "zeni-logo-small" : ""}`} aria-hidden="true"><svg width={small ? 17 : 22} height={small ? 17 : 22} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="16" cy="16" r="13" /><path d="M12 12h8v8h-8z" /></svg></span>;
}

export const App: React.FC = () => {
  const reduced = useReducedMotion();
  const intro = (delay: number) => ({
    initial: reduced ? false as const : { opacity: 0, y: 22 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: reduced ? 0 : 0.8, delay: reduced ? 0 : delay, ease: [0.22, 1, 0.36, 1] as const },
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const navigation = [{ label: "Wallet", href: "#extension-preview-section" }, { label: "Zeni Split", href: "/split" }, { label: "Connect SDK", href: "#connect" }, { label: "Docs", href: "/docs" }, { label: "Security", href: "#pqc" }];
  return <ScrollMotionProvider><div className="site-landing min-h-screen bg-framer-cream text-framer-dark1">
    <ScrollProgress />
    <a href="#main" className="skip-link">Skip to content</a>
    <div className="testnet-banner"><div className="max-w-7xl mx-auto flex flex-wrap items-center justify-center gap-x-3 gap-y-1"><span className="testnet-pill"><span className="status-dot" />QoreChain Testnet · 9800</span><span className="hidden sm:inline"><a href={CHROME_WEB_STORE} target="_blank" rel="noreferrer" className="hover:underline"><strong>Now live on the Chrome Web Store</strong> <span aria-hidden="true">↗</span></a></span></div></div>
    <header className="floating-header"><motion.div {...intro(0)} className="nav-capsule"><a href="#hero" className="flex items-center gap-2.5" aria-label="Zeni home"><Logo /><span className="font-bold tracking-tight text-framer-dark1 text-lg">ZENI</span><span className="hidden sm:inline text-[12px] font-mono px-1.5 py-0.5 rounded bg-orange-100 text-framer-dark1/70">PQC VAULT</span></a><nav aria-label="Main navigation" className="hidden md:flex items-center gap-6 text-sm font-medium text-framer-dark1/70">{navigation.map(link => <a key={link.href} className="hover:text-framer-orange transition-colors" href={link.href}>{link.label}</a>)}</nav><div className="flex gap-2 items-center"><a href={CHROME_WEB_STORE} target="_blank" rel="noreferrer" className="framer-btn-orange px-3 sm:px-4 py-2 text-xs font-semibold text-white inline-flex gap-2 items-center"><Chrome size={14} />Add to Chrome</a><button className="md:hidden p-2 text-framer-dark1/80" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} aria-controls="mobile-menu" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={20} /> : <Menu size={20} />}</button></div></motion.div>
      {menuOpen && <motion.nav {...intro(0)} id="mobile-menu" aria-label="Mobile navigation" className="md:hidden rounded-2xl bg-white border border-orange-100 p-3 mt-2 shadow-xl">{navigation.map(link => <a key={link.href} href={link.href} onClick={() => setMenuOpen(false)} className="block p-3 rounded-xl text-sm text-framer-dark1/80 hover:bg-orange-100">{link.label}</a>)}</motion.nav>}
    </header>
    <main id="main">
      <WalletHero storeUrl={CHROME_WEB_STORE} />
      <ScrollScene name="why-zeni"><WalletComparison /></ScrollScene>
      <ScrollScene name="wallet-preview"><ExtensionShowcase /></ScrollScene>
      <SecurityJourney />
      <ScrollScene name="connect"><ConnectShowcase /></ScrollScene>
      <ScrollScene name="install"><InstallSection /></ScrollScene>
    </main>
    <ScrollScene name="footer" variant="footer"><footer className="border-t border-framer-dark1/10 py-10 sm:py-12 px-6 text-xs text-framer-dark1/60"><div className="max-w-6xl mx-auto flex flex-col lg:flex-row items-center justify-between gap-6"><div className="flex flex-wrap justify-center items-center gap-2"><Logo small /><span className="font-bold text-framer-dark1 text-sm">ZENI WALLET</span><span className="text-[12px] font-mono ml-1">© {new Date().getFullYear()} Zeni · Open source, MIT licensed.</span></div><nav aria-label="Footer navigation" className="flex flex-wrap justify-center gap-x-6 gap-y-3 text-[12px] font-mono"><a href="#hero">Home</a><a href={CHROME_WEB_STORE} target="_blank" rel="noreferrer">Chrome Web Store</a><a href="/docs">Documentation</a><a href="/privacy.html">Privacy policy</a><a href={CONNECT_DEMO} target="_blank" rel="noreferrer">Connect Demo</a><a href="#extension-preview-section">Extension UI</a><a href="#why-zeni">Why Zeni?</a><a href="#pqc">NIST ML-DSA-87</a></nav></div></footer></ScrollScene>
  </div></ScrollMotionProvider>;
};
