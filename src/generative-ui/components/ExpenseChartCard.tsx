/**
 * expense_chart 组件：展示支出分类列表、按金额占比的横向条形图与总额。
 * 使用原生 View/Text 绘制，不依赖图表库。
 */

import { StyleSheet, Text, View } from 'react-native';

import type { UIIntent } from '../protocol';

type ExpenseIntent = Extract<UIIntent, { type: 'expense_chart' }>;

const BAR_COLORS = ['#175CD3', '#2E90FA', '#53B1FD', '#84ADEA', '#B2DDFF'];

function formatAmount(amount: number): string {
  if (!Number.isFinite(amount)) {
    return '0 元';
  }
  const normalized = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  return `${normalized} 元`;
}

function barWidth(amount: number, maxAmount: number): `${number}%` {
  if (!Number.isFinite(amount) || maxAmount <= 0 || amount <= 0) {
    return '0%';
  }
  const percent = Math.max(4, Math.min(100, Math.round((amount / maxAmount) * 100)));
  return `${percent}%`;
}

export function ExpenseChartCard({ intent }: { intent: ExpenseIntent }) {
  const total = intent.items.reduce(
    (sum, item) => sum + (Number.isFinite(item.amount) ? item.amount : 0),
    0,
  );
  const maxAmount = intent.items.reduce(
    (max, item) => Math.max(max, Number.isFinite(item.amount) ? item.amount : 0),
    0,
  );

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>{intent.title}</Text>
        <Text style={styles.total}>合计 {formatAmount(total)}</Text>
      </View>
      {intent.items.length === 0 ? (
        <Text style={styles.emptyText}>暂无支出条目</Text>
      ) : (
        <View style={styles.chart}>
          {intent.items.map((item, index) => (
            <View key={`${item.category}-${index}`} style={styles.row}>
              <View style={styles.labelRow}>
                <Text style={styles.category} numberOfLines={1}>
                  {item.category}
                </Text>
                <Text style={styles.amount}>{formatAmount(item.amount)}</Text>
              </View>
              <View style={styles.track}>
                <View
                  style={[
                    styles.bar,
                    {
                      width: barWidth(item.amount, maxAmount),
                      backgroundColor: BAR_COLORS[index % BAR_COLORS.length],
                    },
                  ]}
                />
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  title: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: '#101828' },
  total: { fontSize: 13, fontWeight: '700', color: '#175CD3' },
  emptyText: { fontSize: 13, color: '#667085' },
  chart: { gap: 8 },
  row: { gap: 4 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  category: { flexShrink: 1, fontSize: 13, color: '#344054' },
  amount: { fontSize: 13, fontWeight: '600', color: '#344054' },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#F2F4F7',
    overflow: 'hidden',
  },
  bar: { height: 8, borderRadius: 4 },
});
