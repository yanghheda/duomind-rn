/**
 * itinerary_card 组件：展示目的地与按天分组的行程安排。
 * 只渲染已校验数据，不发起网络请求。
 */

import { StyleSheet, Text, View } from 'react-native';

import type { UIIntent } from '../protocol';

type ItineraryIntent = Extract<UIIntent, { type: 'itinerary_card' }>;

export function ItineraryCard({ intent }: { intent: ItineraryIntent }) {
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{intent.destination}</Text>
      {intent.days.length === 0 ? (
        <Text style={styles.emptyText}>暂无行程安排</Text>
      ) : (
        intent.days.map((day, index) => (
          <View key={`${day.day}-${index}`} style={styles.dayBlock}>
            <View style={styles.dayHeader}>
              <View style={styles.dayPill}>
                <Text style={styles.dayPillText}>第 {day.day} 天</Text>
              </View>
              <Text style={styles.dayTitle}>{day.title}</Text>
            </View>
            {day.items.map((item, itemIndex) => (
              <View key={`${itemIndex}-${item}`} style={styles.itemRow}>
                <Text style={styles.bullet}>•</Text>
                <Text style={styles.itemText}>{item}</Text>
              </View>
            ))}
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  title: { fontSize: 16, fontWeight: '700', color: '#101828' },
  emptyText: { fontSize: 13, color: '#667085' },
  dayBlock: {
    backgroundColor: '#F9FAFB',
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  dayHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dayPill: {
    backgroundColor: '#F4EBFF',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  dayPillText: { fontSize: 11, fontWeight: '700', color: '#6941C6' },
  dayTitle: { flexShrink: 1, fontSize: 14, fontWeight: '600', color: '#344054' },
  itemRow: { flexDirection: 'row', gap: 6 },
  bullet: { fontSize: 13, color: '#667085' },
  itemText: { flex: 1, fontSize: 13, lineHeight: 20, color: '#475467' },
});
