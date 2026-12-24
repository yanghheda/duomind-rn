/**
 * weather_card 组件：展示城市、温度、天气状况与穿衣/出行提示。
 */

import { StyleSheet, Text, View } from 'react-native';

import type { UIIntent } from '../protocol';

type WeatherIntent = Extract<UIIntent, { type: 'weather_card' }>;

function formatTemp(temp: number): string {
  if (!Number.isFinite(temp)) {
    return '—';
  }
  return `${Math.round(temp)}°C`;
}

export function WeatherCard({ intent }: { intent: WeatherIntent }) {
  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.cityBox}>
          <Text style={styles.city}>{intent.city}</Text>
          <Text style={styles.condition}>{intent.condition}</Text>
        </View>
        <Text style={styles.temp}>{formatTemp(intent.temp)}</Text>
      </View>
      <View style={styles.tipsBox}>
        <Text style={styles.tipsLabel}>出行提示</Text>
        <Text style={styles.tipsText}>{intent.tips}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  cityBox: { flexShrink: 1, gap: 2 },
  city: { fontSize: 16, fontWeight: '700', color: '#101828' },
  condition: { fontSize: 13, color: '#667085' },
  temp: { fontSize: 26, fontWeight: '700', color: '#175CD3' },
  tipsBox: { backgroundColor: '#F9FAFB', borderRadius: 10, padding: 10, gap: 4 },
  tipsLabel: { fontSize: 11, fontWeight: '700', color: '#667085' },
  tipsText: { fontSize: 13, lineHeight: 20, color: '#344054' },
});
