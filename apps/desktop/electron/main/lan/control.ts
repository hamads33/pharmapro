import type { IpcResult } from '@pharmapro/contracts';
import type { ActionContext } from '../services/context';

/** The main counter's LAN server, as the IPC handlers see it (M6B). */
export interface LanControl {
  status(ctx: ActionContext): IpcResult<'getLanStatus'>;
  setEnabled(ctx: ActionContext, enabled: boolean): Promise<IpcResult<'setLanEnabled'>>;
  pairingCode(ctx: ActionContext, counterId: string): Promise<IpcResult<'createPairingCode'>>;
}
