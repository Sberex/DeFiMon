import { useState } from 'react';
import './styles/market-outlook.css';
/** Above Simple view, after the sign-in on /marketoutlook. Some browsers inside wallet apps start no download by themselves. */
export function ReportNotice({ link }: { link: string }) {
  const [open, setOpen] = useState(true); if (!open) return null;
  return <section className="report-notice" aria-label="Your report"><p role="status"><strong>Your report is downloading.</strong> If nothing happens, <a href={link}>download it here</a>. Below is what DeFiMon sees in your wallet.</p><button type="button" className="text-button" onClick={() => setOpen(false)}>Close</button></section>;
}
