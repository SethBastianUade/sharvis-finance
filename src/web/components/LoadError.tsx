// A screen that couldn't load its data: the reason plus "Reintentar", which re-mounts the screen so it fetches again.
import { retry } from "../api";

export function LoadError({ msg, onRetry = retry }: { msg: string; onRetry?: () => void }) {
  return (
    <div class="load-error" role="alert">
      <p class="error">{msg}</p>
      <button type="button" class="btn secondary" onClick={onRetry}>Reintentar</button>
    </div>
  );
}
