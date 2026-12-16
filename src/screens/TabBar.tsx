// The bottom tab bar (D46): fixed, five tabs, mint when active. Tapping the
// tab you're in goes back to its top page (or scrolls to the top).
import type { ReactNode } from 'react';
import { TAB_LABEL, TABS, tapTab, type Tab } from '../router';
import { FoodIcon, HealthIcon, SupplementsIcon, TodayIcon, TrainingIcon } from '../ui/icons';

const ICON: Record<Tab, () => ReactNode> = {
  today: TodayIcon,
  food: FoodIcon,
  supplements: SupplementsIcon,
  training: TrainingIcon,
  health: HealthIcon,
};

export function TabBar({ active }: { active: Tab }) {
  return (
    <nav className="tab-bar" aria-label="Tabs">
      {TABS.map((tab) => {
        const Icon = ICON[tab];
        return (
          <button
            key={tab}
            className={`tab${tab === active ? ' on' : ''}`}
            aria-current={tab === active ? 'page' : undefined}
            onClick={() => tapTab(tab)}
          >
            <Icon />
            <span>{TAB_LABEL[tab]}</span>
          </button>
        );
      })}
    </nav>
  );
}
