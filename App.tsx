/** DuoMind 应用入口：挂载安全区域、前后台生命周期监听与导航。 */

import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useBenchmarkStore } from './src/benchmark/useBenchmarkStore';
import { useModelLifecycle } from './src/hooks/useModelLifecycle';
import RootNavigator from './src/navigation/RootNavigator';
import { startNetworkMonitor, stopNetworkMonitor } from './src/services/network';
import { useSettingsStore } from './src/store/useSettingsStore';

function AppContent() {
  useModelLifecycle();
  useEffect(() => {
    // 启动即恢复云端配置与推理参数，并同步给 CloudEngine；存储内 Key 仅存系统安全存储。
    void useSettingsStore.getState().loadSettings();
    void useBenchmarkStore.getState().load();
    startNetworkMonitor();
    return () => {
      stopNetworkMonitor();
    };
  }, []);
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
