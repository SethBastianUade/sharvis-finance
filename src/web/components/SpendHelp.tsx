// The one explanation of the month's two expense numbers, next to every place that shows them.
export function SpendHelp() {
  return (
    <details class="spend-help">
      <summary>¿Cómo se calcula?</summary>
      <p>
        <strong>Consumiste</strong>: lo que compraste en el mes, por fecha de compra. Una compra en cuotas cuenta entera el mes que la hiciste.{" "}
        <strong>Pagás</strong>: lo que sale de tus cuentas ese mes; las cuotas cuentan el mes en que vence cada una. En los dos va solo tu parte de los
        gastos compartidos e incluyen lo hecho y lo que falta. Los pagos de resúmenes y los movimientos entre cuentas no suman.
      </p>
    </details>
  );
}
