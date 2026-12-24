/**
 * 引擎徽标：展示本条 assistant 消息最终使用的引擎（端侧/云端）与路由 reason 文案。
 */

import { StyleSheet, Text, View } from 'react-native';

import type { EngineId, RouteReason } from '../engines/types';
import { getRouteReasonLabel } from '../router/routeLabels';

interface EngineBadgeProps {
  engine: EngineId;
  reason?: RouteReason;
}

export function EngineBadge({ engine, reason }: EngineBadgeProps) {
  const isCloud = engine === 'cloud';
  return (
    <View style={styles.row}>
      <View style={[styles.pill, isCloud ? styles.cloudPill : styles.localPill]}>
        <Text style={[styles.pillText, isCloud ? styles.cloudText : styles.localText]}>
          {isCloud ? '云端' : '端侧'}
        </Text>
      </View>
      {reason ? (
        <Text style={styles.reasonText} numberOfLines={2}>
          {getRouteReasonLabel(reason)}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  pill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  localPill: { backgroundColor: '#E0F2FE' },
  cloudPill: { backgroundColor: '#F4EBFF' },
  pillText: { fontSize: 11, fontWeight: '700' },
  localText: { color: '#026AA2' },
  cloudText: { color: '#6941C6' },
  reasonText: { flexShrink: 1, fontSize: 11, color: '#667085' },
});
