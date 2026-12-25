import { BetsView } from './BetsView';
import { ExitCheck, useExits } from './ExitCheck';
import { HealthView } from './HealthView';
import { LossView } from './LossView';
import { PlannedStepView } from './PlannedStep';
import type { Portfolio } from './types';
import { WhenFree } from './WhenFree';
/** The part of Risk assessment in dollars: is something wrong today, what could you lose, can you get out, and what a planned step would change. */
export function RiskDetails({ portfolio, overview, netValue, demo }: { portfolio: Portfolio; /** Without Bad debt, as in net value. */ overview: Portfolio; netValue: number | null; demo: boolean }) {
  const exits = useExits(portfolio, !demo);
  return <>{!demo && <HealthView portfolio={overview} netValue={netValue} exits={exits} />}<LossView portfolio={overview} netValue={netValue} /><BetsView portfolio={overview} netValue={netValue} />{!demo && <><ExitCheck portfolio={portfolio} exits={exits} /><WhenFree portfolio={overview} exits={exits} /></>}<PlannedStepView portfolio={overview} netValue={netValue} /></>;
}
