import { ExitCheck, useExits } from './ExitCheck';
import { HealthView } from './HealthView';
import { LossView } from './LossView';
import type { Portfolio } from './types';
/** The part of Risk Assessment in dollars: is something wrong today, what could you lose, and can you get out. */
export function RiskDetails({ portfolio, overview, netValue, demo }: { portfolio: Portfolio; /** Without Bad Debt, as in net value. */ overview: Portfolio; netValue: number | null; demo: boolean }) {
  const exits = useExits(portfolio, !demo);
  return <>{!demo && <HealthView portfolio={overview} netValue={netValue} exits={exits} />}<LossView portfolio={overview} netValue={netValue} />{!demo && <ExitCheck portfolio={portfolio} exits={exits} />}</>;
}
