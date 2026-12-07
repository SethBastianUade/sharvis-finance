// Inicio's "Empezá en 3 pasos" for a brand-new user: which steps are done, derived from data, and whether to show it.

export interface StartData {
  /** At least one gasto or ingreso recorded (Summary.started). */
  started: boolean;
  /** Bank, wallet and cash accounts with today's balance (Balances.accounts). */
  accounts: { balanceCents: number }[];
  /** Credit cards (Balances.cards). */
  cards: unknown[];
}

export interface Steps { accounts: boolean; card: boolean; movement: boolean }

/** Accounts are done once there is more than the template's Efectivo or any balance; the card once one exists or was skipped. */
export function firstSteps(d: StartData, cardSkipped: boolean): Steps {
  return {
    accounts: d.accounts.length > 1 || d.accounts.some((a) => a.balanceCents !== 0),
    card: d.cards.length > 0 || cardSkipped,
    movement: d.started,
  };
}

/** Only for users who never recorded a gasto or ingreso and didn't choose "Saltar por ahora". */
export const showFirstSteps = (started: boolean, dismissed: boolean) => !started && !dismissed;
