/** 根导航：Native Stack 包裹 Bottom Tabs，不使用 expo-router。 */

import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';

import ChatScreen from '../screens/ChatScreen';
import ModelScreen from '../screens/ModelScreen';
import BenchmarkScreen from '../screens/BenchmarkScreen';
import SettingsScreen from '../screens/SettingsScreen';

export type RootStackParamList = {
  主页: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator();

function MainTabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: '#F8FAFC' },
        headerTitleStyle: { color: '#101828', fontWeight: '700' },
        tabBarActiveTintColor: '#175CD3',
        tabBarInactiveTintColor: '#98A2B3',
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
      }}
    >
      <Tab.Screen name="对话" component={ChatScreen} />
      <Tab.Screen name="模型" component={ModelScreen} />
      <Tab.Screen name="基准" component={BenchmarkScreen} />
      <Tab.Screen name="设置" component={SettingsScreen} />
    </Tab.Navigator>
  );
}

export default function RootNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="主页" component={MainTabs} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
