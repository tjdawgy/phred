// Food tab (D46): the full Water and Caffeine cards. Food logging comes later.
import type { SyncController } from '../coros/useSync';
import { LogCards } from './LogCards';

export function Food({ s }: { s: SyncController }) {
  return (
    <main className="tab-page">
      <h1>Food</h1>
      <div className="food-cards">
        <LogCards version={s.version} />
      </div>
      <p className="muted small-text">Food logging coming later.</p>
    </main>
  );
}
