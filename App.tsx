/** DuoMind 应用入口：挂载安全区域、前后台生命周期监听与导航。 */

import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useModelLifecycle } from './src/hooks/useModelLifecycle';
import RootNavigator from './src/navigation/RootNavigator';

function AppContent() {
  useModelLifecycle();
  return (
    <>
      <RootNavigator />
      <StatusBar style="dark" />
    </>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
  );
}
