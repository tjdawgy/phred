import { useSync } from './coros/useSync';
import { useRoute, type Route } from './router';
import { CaffeineDetail } from './screens/CaffeineDetail';
import { CheckinScreen } from './screens/CheckinScreen';
import { CheckinsScreen } from './screens/Checkins';
import { Food } from './screens/Food';
import { CustomFoodScreen, EstimateScreen, FoodAdd, FoodEntryScreen, FoodLibrary, MealEstimateScreen } from './screens/FoodScreens';
import { SavedMealScreen, SavedMealsScreen } from './screens/SavedMeals';
import { Goals } from './screens/Goals';
import { Health } from './screens/Health';
import { LabImportScreen } from './screens/LabImport';
import { LabMarkerScreen } from './screens/LabMarker';
import { LabPanelScreen, LabPanelsScreen } from './screens/LabPanels';
import { LabsScreen, NextLabsScreen } from './screens/Labs';
import { ManualWorkoutScreen } from './screens/ManualWorkout';
import { DayPreviewScreen, ExerciseScreen, SessionScreen, SessionsScreen } from './screens/Lifting';
import { ProgramImportScreen, ProgramScreen } from './screens/ProgramScreens';
import { TrainingGoalsScreen } from './screens/ProgramTests';
import { Settings } from './screens/Settings';
import { Supplements } from './screens/Supplements';
import { SupplementEditor } from './screens/SupplementEditor';
import { SupplementItems } from './screens/SupplementItems';
import { TabBar } from './screens/TabBar';
import { Today } from './screens/Today';
import { Training } from './screens/Training';
import { WaterDetail } from './screens/WaterDetail';
import { WeightDetail } from './screens/Weight';
import { WorkoutDetail } from './screens/WorkoutDetail';
import { ToastProvider } from './ui/Toast';

export default function App() {
  const sync = useSync(); // shared by every screen; also runs auto-sync
  const route = useRoute();
  return (
    <ToastProvider>
      <Screen route={route} sync={sync} />
      <TabBar active={route.tab} />
    </ToastProvider>
  );
}

function Screen({ route, sync }: { route: Route; sync: ReturnType<typeof useSync> }) {
  const p = route.page;
  if (!p) {
    if (route.tab === 'food') return <Food s={sync} day={route.day} />;
    if (route.tab === 'supplements') return <Supplements />;
    if (route.tab === 'training') return <Training s={sync} />;
    if (route.tab === 'health') return <Health s={sync} />;
    return <Today s={sync} />;
  }
  if (p.name === 'settings') return <Settings s={sync} />;
  if (p.name === 'goals') return <Goals />;
  if (p.name === 'checkins') return <CheckinsScreen />;
  if (p.name === 'checkin') return <CheckinScreen key={`${p.kind}/${p.date ?? ''}`} kind={p.kind} date={p.date} />;
  if (p.name === 'weight') return <WeightDetail />;
  if (p.name === 'items') return <SupplementItems />;
  if (p.name === 'item') return <SupplementEditor key={p.id} id={p.id} />;
  if (p.name === 'water') return <WaterDetail version={sync.version} day={route.day} />;
  if (p.name === 'caffeine') return <CaffeineDetail version={sync.version} day={route.day} />;
  if (p.name === 'foodAdd') return <FoodAdd key={p.meal ?? ''} meal={p.meal} day={route.day} />;
  if (p.name === 'foodEntry') return <FoodEntryScreen key={p.id} id={p.id} />;
  if (p.name === 'customFood') return <CustomFoodScreen key={`${p.id}-${p.forDrink ?? ''}`} id={p.id} forDrink={p.forDrink} />;
  if (p.name === 'estimate') return <EstimateScreen key={p.meal ?? ''} meal={p.meal} day={route.day} />;
  if (p.name === 'library') return <FoodLibrary />;
  if (p.name === 'savedMeals') return <SavedMealsScreen />;
  if (p.name === 'savedMeal') return <SavedMealScreen key={p.id} id={p.id} />;
  if (p.name === 'savedMealAdd') return <FoodAdd key={`meal-${p.id}`} savedMealId={Number(p.id)} />;
  if (p.name === 'savedMealEstimate') return <MealEstimateScreen key={p.id} id={p.id} />;
  if (p.name === 'drinkLink') return <FoodAdd key={`link-${p.id}`} linkDrinkId={Number(p.id)} />;
  if (p.name === 'labs') return <LabsScreen />;
  if (p.name === 'labMarker') return <LabMarkerScreen key={p.id} id={p.id} />;
  if (p.name === 'labPanels') return <LabPanelsScreen />;
  if (p.name === 'labPanel') return <LabPanelScreen key={p.id} id={p.id} />;
  if (p.name === 'labImport') return <LabImportScreen />;
  if (p.name === 'labNext') return <NextLabsScreen />;
  if (p.name === 'program') return <ProgramScreen />;
  if (p.name === 'programImport') return <ProgramImportScreen />;
  if (p.name === 'trainingGoals') return <TrainingGoalsScreen />;
  if (p.name === 'session') return <SessionScreen key={p.id} id={p.id} />;
  if (p.name === 'sessions') return <SessionsScreen />;
  if (p.name === 'manualWorkout') return <ManualWorkoutScreen key={p.id} id={p.id} />;
  if (p.name === 'exercise') return <ExerciseScreen key={p.id} name={p.id} />;
  if (p.name === 'dayPreview') return <DayPreviewScreen key={`${p.weekday}-${p.week ?? ''}`} weekday={p.weekday} week={p.week} />;
  return <WorkoutDetail id={p.id} version={sync.version} />;
}
