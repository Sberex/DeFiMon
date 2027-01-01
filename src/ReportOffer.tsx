import { useEffect, useRef, useState } from 'react';
import { MARKET_OUTLOOK, MARKET_REPORT } from './market-report';
import { offerIsOn, offerWasSeen, rememberOffer } from './report-offer';
import './styles/market-outlook.css';
/** The popup on the dashboard that offers the report. Any way of closing it counts as an answer, and it does not come back in this browser. */
export function ReportOffer() {
  const [open, setOpen] = useState(() => offerIsOn() && !offerWasSeen()), dialog = useRef<HTMLDialogElement>(null), BASE = import.meta.env.BASE_URL;
  useEffect(() => { if (!open) return; const box = dialog.current, before = document.documentElement.style.overflow; box?.showModal(); box?.focus(); document.documentElement.style.overflow = 'hidden'; return () => { document.documentElement.style.overflow = before; box?.close(); }; }, [open]);
  if (!open) return null;
  const close = () => { rememberOffer(); setOpen(false); };
  return <dialog ref={dialog} tabIndex={-1} className="report-offer" aria-labelledby="report-offer-title" onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="report-offer-content"><button type="button" className="report-offer-close" aria-label="Close" onClick={close}>×</button>
      <img src={`${BASE}market-report/cover.webp`} width={720} height={1018} alt="" />
      <div><p className="report-offer-kicker">FREE REPORT</p><h2 id="report-offer-title">{MARKET_REPORT.title}</h2>
        <p>Can a rebound erase the losses of 2026? {MARKET_REPORT.pages} pages with price ranges for each quarter and what would move them. You get it by signing in with your wallet.</p>
        <div className="report-offer-actions"><a className="report-offer-go" href={`${BASE}${MARKET_OUTLOOK}`} onClick={() => rememberOffer()}>Get the report</a><button type="button" className="report-offer-skip" onClick={close}>Skip</button></div></div></div>
  </dialog>;
}
