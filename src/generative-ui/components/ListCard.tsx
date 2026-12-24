/**
 * list_card 组件：展示对比/推荐类标题与条目列表，desc 为可选说明。
 */

import { StyleSheet, Text, View } from 'react-native';

import type { UIIntent } from '../protocol';

type ListIntent = Extract<UIIntent, { type: 'list_card' }>;

export function ListCard({ intent }: { intent: ListIntent }) {
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{intent.title}</Text>
      {intent.items.length === 0 ? (
        <Text style={styles.emptyText}>暂无条目</Text>
      ) : (
        <View style={styles.list}>
          {intent.items.map((item, index) => (
            <View key={`${index}-${item.title}`} style={styles.itemRow}>
              <View style={styles.indexPill}>
                <Text style={styles.indexText}>{index + 1}</Text>
              </View>
              <View style={styles.itemBody}>
                <Text style={styles.itemTitle}>{item.title}</Text>
                {item.desc && item.desc.trim().length > 0 ? (
                  <Text style={styles.itemDesc}>{item.desc}</Text>
                ) : null}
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
  title: { fontSize: 16, fontWeight: '700', color: '#101828' },
  emptyText: { fontSize: 13, color: '#667085' },
  list: { gap: 8 },
  itemRow: { flexDirection: 'row', gap: 10 },
  indexPill: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  indexText: { fontSize: 12, fontWeight: '700', color: '#026AA2' },
  itemBody: { flex: 1, gap: 2 },
  itemTitle: { fontSize: 14, fontWeight: '600', color: '#344054' },
  itemDesc: { fontSize: 13, lineHeight: 19, color: '#667085' },
});
