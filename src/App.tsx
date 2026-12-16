import { useSync } from './coros/useSync';
import { useRoute } from './router';
import { Settings } from './screens/Settings';
import { Today } from './screens/Today';
import { WorkoutDetail } from './screens/WorkoutDetail';

export default function App() {
  const sync = useSync(); // shared by every screen; also runs auto-sync
  const route = useRoute();
  if (route.name === 'settings') return <Settings s={sync} />;
  if (route.name === 'workout') return <WorkoutDetail id={route.id} version={sync.version} />;
  return <Today s={sync} />;
}
