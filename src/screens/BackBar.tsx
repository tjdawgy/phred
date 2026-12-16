import { goBack } from '../router';
import { ChevronLeft } from '../ui/icons';

/** Top bar with a back button and the screen title. */
export function BackBar({ title, back = 'Today' }: { title: string; back?: string }) {
  return (
    <header className="back-bar">
      <button className="back-button" onClick={goBack}>
        <ChevronLeft /> {back}
      </button>
      <h1>{title}</h1>
    </header>
  );
}
