import { backLabel, goBack } from '../router';
import { ChevronLeft } from '../ui/icons';

/** Top bar with a back button (named after where it goes) and the screen title. */
export function BackBar({ title }: { title: string }) {
  return (
    <header className="back-bar">
      <button className="back-button" onClick={goBack}>
        <ChevronLeft /> {backLabel()}
      </button>
      <h1>{title}</h1>
    </header>
  );
}
