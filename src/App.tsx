import { useSync } from './coros/useSync';
import { useRoute } from './router';
import { CaffeineDetail } from './screens/CaffeineDetail';
import { CheckinScreen } from './screens/CheckinScreen';
import { CheckinsScreen } from './screens/Checkins';
import { Goals } from './screens/Goals';
import { Settings } from './screens/Settings';
import { Today } from './screens/Today';
import { WaterDetail } from './screens/WaterDetail';
import { WeightDetail } from './screens/Weight';
import { WorkoutDetail } from './screens/WorkoutDetail';
import { ToastProvider } from './ui/Toast';

export default function App() {
  const sync = useSync(); // shared by every screen; also runs auto-sync
  return (
    <ToastProvider>
      <Screen sync={sync} />
    </ToastProvider>
  );
}

function Screen({ sync }: { sync: ReturnType<typeof useSync> }) {
  const route = useRoute();
  if (route.name === 'settings') return <Settings s={sync} />;
  if (route.name === 'goals') return <Goals />;
  if (route.name === 'checkins') return <CheckinsScreen />;
  if (route.name === 'checkin') return <CheckinScreen key={`${route.kind}/${route.date ?? ''}`} kind={route.kind} date={route.date} />;
  if (route.name === 'weight') return <WeightDetail />;
  if (route.name === 'water') return <WaterDetail version={sync.version} />;
  if (route.name === 'caffeine') return <CaffeineDetail version={sync.version} />;
  if (route.name === 'workout') return <WorkoutDetail id={route.id} version={sync.version} />;
  return <Today s={sync} />;
}
