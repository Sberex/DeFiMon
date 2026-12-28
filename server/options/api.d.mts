import type { Router } from 'express';
export interface RunView {
  run: string;
  version: string;
}
export const firstView: RunView;
export function optionsRouter(
  source?: () => Promise<{ view: object; heartbeat: number | null }>,
  method?: RunView,
  connect?: () => object,
): Router;
