// Loading placeholders. Each screen draws its skeleton with the same classes as the real content and `Sk` bars in
// place of the text, so the line heights match and nothing jumps when the data arrives.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

/** A text-height bar; inside a real element it takes that element's line height. */
export const Sk = ({ w = "60%" }: { w?: string | number }) => <span class="sk" style={{ width: w }} />;

/** Wraps a skeleton: it takes its space at once but stays invisible for 150 ms, so fast answers never flash. */
export function Loading({ children }: { children: ComponentChildren }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 150);
    return () => clearTimeout(t);
  }, []);
  return (
    <div class={shown ? "skel on" : "skel"} aria-busy="true">
      <span class="sr-only" role="status">Cargando…</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

const WIDTHS = ["58%", "44%", "66%", "50%", "38%", "62%"];

/** Rows of a `.list`: title and subtitle on the left, an amount on the right. */
export function SkList({ n = 4, style, variant, tile }: { tile?: boolean; n?: number; style?: Record<string, string | number>; variant?: "panel" | "sublist" }) {
  return (
    <ul class={variant ? `list ${variant}` : "list"} style={style}>
      {Array.from({ length: n }, (_, i) => (
        <li key={i}>
          <div class="item">
            {tile && <span class="tile sk" />}
            <span class="grow">
              <span class="title" style={{ display: "block" }}><Sk w={WIDTHS[i % WIDTHS.length]} /></span>
              <span class="sub"><Sk w="32%" /></span>
            </span>
            <span class="money"><Sk w={84} /></span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A `.totals` grid of `n` cells (2 or 4). */
export const SkTotals = ({ n = 2 }: { n?: number }) => (
  <div class="totals">
    {Array.from({ length: n }, (_, i) => (
      <div key={i}><span class="sub"><Sk w="55%" /></span><strong><Sk w="70%" /></strong></div>
    ))}
  </div>
);

/** Eyebrow label plus the big figure, as at the top of Cuentas, Gastos, Inversiones and Cobertura. */
export const SkFigure = () => (
  <>
    <span class="eyebrow"><Sk w="36%" /></span>
    <strong class="figure"><Sk w="62%" /></strong>
  </>
);

/** Rows of a `.bars` list: name and amount. */
export const SkBars = ({ n = 3 }: { n?: number }) => (
  <ul class="bars">
    {Array.from({ length: n }, (_, i) => (
      <li key={i}><span class="title"><Sk w={WIDTHS[i % WIDTHS.length]} /></span><span class="money"><Sk w={80} /></span></li>
    ))}
  </ul>
);

/** Days of a list grouped by date, as in Movimientos and Agenda. */
export const SkDays = ({ days = 2, rows = 3, tile }: { days?: number; rows?: number; tile?: boolean }) => (
  <>
    {Array.from({ length: days }, (_, i) => (
      <section class="day" key={i}>
        <h2><Sk w="28%" /></h2>
        <SkList n={rows} tile={tile} />
      </section>
    ))}
  </>
);

/** The projection chart's box (same 360:164 viewBox), with its one-line verdict and the "¿Cómo se calcula?" row. */
export const SkChart = () => (
  <>
    <p class="muted" style={{ marginTop: 0 }}><Sk w="60%" /></p>
    <div class="sk sk-box" style={{ aspectRatio: "360 / 164" }} />
    <SkExplain />
  </>
);

/** Placeholder for a collapsed Explain row. */
export const SkExplain = () => (
  <div class="spend-help" style={{ minHeight: "var(--tap)", display: "flex", alignItems: "center" }}><Sk w="35%" /></div>
);
