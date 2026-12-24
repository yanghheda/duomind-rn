/**
 * confirm_card 组件：展示确认类交互（记账、提醒等）的标题、动作与明细。
 * 确认/取消仅维护本地展示状态，不调用任何后端。
 */

import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { UIIntent } from '../protocol';

type ConfirmIntent = Extract<UIIntent, { type: 'confirm_card' }>;
type ConfirmState = 'pending' | 'confirmed' | 'cancelled';

const ACTION_LABELS: Record<string, string> = {
  add_expense: '记账',
  set_reminder: '设置提醒',
  confirm: '请确认',
};

function formatAction(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

function formatPayloadValue(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value === null || value === undefined) {
    return '—';
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatPayloadKey(key: string): string {
  const keyLabels: Record<string, string> = {
    amount: '金额',
    category: '分类',
    note: '备注',
    date: '日期',
    time: '时间',
    title: '事项',
  };
  return keyLabels[key] ?? key;
}

export function ConfirmCard({ intent }: { intent: ConfirmIntent }) {
  const [state, setState] = useState<ConfirmState>('pending');
  const entries = Object.entries(intent.payload);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.actionPill}>
          <Text style={styles.actionText}>{formatAction(intent.action)}</Text>
        </View>
        <Text style={styles.title}>{intent.title}</Text>
      </View>

      {entries.length > 0 ? (
        <View style={styles.payloadBox}>
          {entries.map(([key, value]) => (
            <View key={key} style={styles.payloadRow}>
              <Text style={styles.payloadKey}>{formatPayloadKey(key)}</Text>
              <Text style={styles.payloadValue}>{formatPayloadValue(value)}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {state === 'pending' ? (
        <View style={styles.buttonRow}>
          <Pressable style={[styles.button, styles.confirmButton]} onPress={() => setState('confirmed')}>
            <Text style={styles.confirmText}>确认</Text>
          </Pressable>
          <Pressable style={[styles.button, styles.cancelButton]} onPress={() => setState('cancelled')}>
            <Text style={styles.cancelText}>取消</Text>
          </Pressable>
        </View>
      ) : (
        <Text style={state === 'confirmed' ? styles.confirmedText : styles.cancelledText}>
          {state === 'confirmed' ? '已确认（本地演示，未写入真实数据）' : '已取消'}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  actionPill: {
    backgroundColor: '#E0F2FE',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  actionText: { fontSize: 11, fontWeight: '700', color: '#026AA2' },
  title: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: '#101828' },
  payloadBox: { backgroundColor: '#F9FAFB', borderRadius: 10, padding: 10, gap: 6 },
  payloadRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  payloadKey: { fontSize: 13, color: '#667085' },
  payloadValue: { flexShrink: 1, fontSize: 13, fontWeight: '600', color: '#344054', textAlign: 'right' },
  buttonRow: { flexDirection: 'row', gap: 8 },
  button: { flex: 1, borderRadius: 10, paddingVertical: 9, alignItems: 'center' },
  confirmButton: { backgroundColor: '#175CD3' },
  cancelButton: { backgroundColor: '#F2F4F7' },
  confirmText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  cancelText: { color: '#344054', fontSize: 14, fontWeight: '600' },
  confirmedText: { fontSize: 13, color: '#027A48', fontWeight: '600' },
  cancelledText: { fontSize: 13, color: '#667085' },
});
