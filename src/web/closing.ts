// The closing-rule choices of a card and how they read, shared by the new-card sheet and Ajustes.
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const THURSDAY = 4;

const option = (label: string, closingDay: number, closingWeekday: number) => ({ value: `${closingWeekday}:${closingDay}`, label, closingDay, closingWeekday });

export const CLOSING_OPTIONS = [
  option("Jueves más cercano al 7", 7, THURSDAY),
  option("Jueves más cercano al 20", 20, THURSDAY),
  option("Último jueves (cerca del 30)", 30, THURSDAY),
  ...WEEKDAYS.flatMap((d, i) => (i === THURSDAY ? [] : [option(`Último ${d}`, 30, i)])),
];

/** The option a stored weekday rule shows as: any day other than 7 or 20 means "last of the month". */
export const closingValue = (day: number, weekday: number) => `${weekday}:${weekday === THURSDAY && (day === 7 || day === 20) ? day : 30}`;

export const closingLabel = (day: number | null, weekday: number | null) => {
  if (weekday === null) return `cierra el ${day}`;
  return day === 7 || day === 20 ? `cierra el ${WEEKDAYS[weekday]} más cercano al ${day}` : `cierra el último ${WEEKDAYS[weekday]} del mes`;
};
