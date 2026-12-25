/**
 * 基准看板：展示本机持久化的真实请求指标（F7），并提供同一 prompt 的参数对比（F9）。
 * 所有数据均来自真实请求自动落库；无数据时显示空态，不预置、不估算任何数字。
 */

import { useEffect } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorBanner } from '../components/ScreenState';
import {
  getDeviceInfo,
  groupLocalComparisonsByPrompt,
  summarizeRecords,
  type BenchmarkRecord,
  type BenchmarkStats,
} from '../benchmark/metrics';
import { useBenchmarkStore } from '../benchmark/useBenchmarkStore';
import {
  formatDuration,
  formatMegabytes,
  formatTimestamp,
  formatTokensPerSecond,
} from '../utils/format';

function formatOptionalDuration(value: number | null): string {
  return value === null ? '—' : formatDuration(value);
}

function formatOptionalSpeed(value: number | null): string {
  return value === null ? '—' : formatTokensPerSecond(value);
}

function formatOptionalTokens(value: number | null): string {
  return value === null ? '—' : Math.round(value).toString();
}

function engineLabel(engine: BenchmarkRecord['engine']): string {
  return engine === 'local' ? '端侧' : '云端';
}

function kindLabel(kind: BenchmarkRecord['kind']): string {
  return kind === 'chat' ? '对话' : '摘要';
}

function recordParamLabel(record: BenchmarkRecord): string {
  if (record.engine !== 'local') {
    return `temp ${record.temperature.toFixed(1)}`;
  }
  return `KV ${record.kvCacheType ?? '未记录'} · n_ctx ${record.nCtx ?? '—'} · temp ${record.temperature.toFixed(1)}`;
}

function EngineStatsCard({
  title,
  stats,
  isLocal,
}: {
  title: string;
  stats: BenchmarkStats;
  isLocal: boolean;
}) {
  if (stats.count === 0) {
    return (
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{title}</Text>
        <Text style={styles.emptySmall}>暂无真实样本；完成一次对话后自动采集。</Text>
      </View>
    );
  }
  const memoryText =
    stats.avgMemoryMb !== null
      ? `${formatMegabytes(stats.avgMemoryMb)}（${stats.memorySamples} 次实测）`
      : '未采集（未获得进程内存读数）';
  const tokenText =
    stats.tokenSamples > 0
      ? `${formatOptionalTokens(stats.avgPromptTokens)} / ${formatOptionalTokens(
          stats.avgCompletionTokens,
        )}（${stats.tokenSamples} 次有效）`
      : '未采集（服务端未返回 usage）';
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.metaText}>
        样本数：{stats.count} · 有效速度样本：{stats.speedSamples}
      </Text>
      <Text style={styles.statLine}>
        平均 TTFT：{formatOptionalDuration(stats.avgTtftMs)}
      </Text>
      <Text style={styles.statLine}>
        平均生成速度：{formatOptionalSpeed(stats.avgTokensPerSec)}
      </Text>
      <Text style={styles.statLine}>
        平均总耗时：{formatOptionalDuration(stats.avgTotalMs)}
      </Text>
      <Text style={styles.statLine}>
        平均 prompt / completion tokens：{tokenText}
      </Text>
      {isLocal ? (
        <>
          <Text style={styles.statLine}>
            模型加载耗时（平均值）：{formatOptionalDuration(stats.avgModelLoadMs)}
          </Text>
          <Text style={styles.statLine}>
            模型文件大小：{stats.avgModelFileSizeMb === null
              ? '—'
              : formatMegabytes(stats.avgModelFileSizeMb)}
          </Text>
          <Text style={styles.statLine}>进程内存占用：{memoryText}</Text>
        </>
      ) : null}
    </View>
  );
}

export default function BenchmarkScreen() {
  const records = useBenchmarkStore((state) => state.records);
  const intentParseFails = useBenchmarkStore((state) => state.intentParseFails);
  const hydrated = useBenchmarkStore((state) => state.hydrated);
  const loading = useBenchmarkStore((state) => state.loading);
  const error = useBenchmarkStore((state) => state.error);
  const load = useBenchmarkStore((state) => state.load);
  const clear = useBenchmarkStore((state) => state.clear);

  useEffect(() => {
    if (!hydrated && !loading) {
      void load();
    }
  }, [hydrated, loading, load]);

  const deviceInfo = getDeviceInfo();
  const localStats = summarizeRecords(records, { engine: 'local', kind: 'chat' });
  const cloudStats = summarizeRecords(records, { engine: 'cloud', kind: 'chat' });
  const summaryStats = summarizeRecords(records, { kind: 'summarize' });
  const overallStats = summarizeRecords(records);
  const comparisons = groupLocalComparisonsByPrompt(records);
  const recentRecords = [...records].sort((left, right) => right.timestamp - left.timestamp).slice(0, 8);
  const recentFailures = [...intentParseFails]
    .sort((left, right) => right.timestamp - left.timestamp)
    .slice(0, 5);
  const hasData = records.length > 0 || intentParseFails.length > 0;

  const handleClear = () => {
    Alert.alert(
      '清空基准数据',
      '将删除本机持久化的所有基准记录与 intent_parse_fail 事件，不可恢复。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '清空',
          style: 'destructive',
          onPress: () => {
            void clear();
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView edges={['bottom']} style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>基准看板</Text>
        <Text style={styles.subtitle}>
          所有数字均来自本机真实请求自动落库，不预置、不估算。
        </Text>
        <View style={styles.deviceBox}>
          <Text style={styles.deviceText}>
            设备：{deviceInfo.modelName} · {deviceInfo.osName} {deviceInfo.osVersion}
            {deviceInfo.totalMemoryMb !== undefined
              ? ` · 设备总内存 ${Math.round(deviceInfo.totalMemoryMb / 1024)} GB`
              : ''}
          </Text>
          {overallStats.firstTimestamp !== null && overallStats.lastTimestamp !== null ? (
            <Text style={styles.deviceText}>
              采集时间：{formatTimestamp(overallStats.firstTimestamp)} ~{' '}
              {formatTimestamp(overallStats.lastTimestamp)}
            </Text>
          ) : null}
        </View>

        <ErrorBanner message={error} />

        {!hydrated && loading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color="#175CD3" size="small" />
            <Text style={styles.metaText}>正在读取本机基准数据…</Text>
          </View>
        ) : null}

        {hydrated && !hasData ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>暂无基准数据</Text>
            <Text style={styles.emptySmall}>
              完成一次真实对话后会自动落库一条记录；这里将展示 TTFT、tok/s、总耗时、token 数，
              端侧还会展示模型加载耗时、模型文件大小与真实进程内存。当前不预置任何 Benchmark 数据。
            </Text>
          </View>
        ) : null}

        <EngineStatsCard title="端侧推理（真实样本）" stats={localStats} isLocal />
        <EngineStatsCard title="云端推理（真实样本）" stats={cloudStats} isLocal={false} />
        {summaryStats.count > 0 ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>上下文压缩摘要请求</Text>
            <Text style={styles.statLine}>
              样本数：{summaryStats.count}（独立于对话统计，不混入端侧/云端分组）
            </Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>同一 Prompt 参数对比（端侧）</Text>
          <Text style={styles.metaText}>
            使用同一指令，在设置页切换 KV Cache q8_0 / n_ctx / temperature 并重新加载模型后再次发送，
            即可在此对比真实 tok/s。
          </Text>
          {comparisons.length === 0 ? (
            <Text style={styles.emptySmall}>暂无端侧对话记录可对比。</Text>
          ) : (
            comparisons.slice(0, 5).map((comparison) => (
              <View key={comparison.promptHash} style={styles.comparePrompt}>
                <Text style={styles.promptText}>
                  “{comparison.promptPreview}”{comparison.hasMultipleParams ? ' · 可对比' : ''}
                </Text>
                {comparison.groups.map((group) => (
                  <View key={group.paramKey} style={styles.paramRow}>
                    <Text style={styles.paramLabel}>{group.label}</Text>
                    <Text style={styles.paramMeta}>
                      样本 {group.count} · 平均 {formatOptionalSpeed(group.avgTokensPerSec)} · TTFT{' '}
                      {formatOptionalDuration(group.avgTtftMs)} · 总耗时{' '}
                      {formatOptionalDuration(group.avgTotalMs)}
                    </Text>
                  </View>
                ))}
              </View>
            ))
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>intent_parse_fail（已持久化）</Text>
          <Text style={styles.metaText}>累计：{intentParseFails.length} 次</Text>
          {recentFailures.length === 0 ? (
            <Text style={styles.emptySmall}>暂无结构化解析失败记录。</Text>
          ) : (
            recentFailures.map((event, index) => (
              <Text key={`${event.timestamp}-${index}`} style={styles.listText}>
                {formatTimestamp(event.timestamp)} · {engineLabel(event.engine)} · {event.model} ·{' '}
                {event.reason}
              </Text>
            ))
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>最近请求记录</Text>
          {recentRecords.length === 0 ? (
            <Text style={styles.emptySmall}>暂无记录。</Text>
          ) : (
            recentRecords.map((record) => (
              <View key={record.id} style={styles.recordItem}>
                <Text style={styles.recordHead}>
                  {formatTimestamp(record.timestamp)} · {engineLabel(record.engine)} ·{' '}
                  {kindLabel(record.kind)} · {record.model}
                </Text>
                <Text style={styles.recordPrompt}>“{record.promptPreview}”</Text>
                <Text style={styles.recordMeta}>
                  {recordParamLabel(record)} · TTFT {formatDuration(record.ttftMs)} ·{' '}
                  {formatTokensPerSecond(record.tokensPerSec)} · 总耗时{' '}
                  {formatDuration(record.totalMs)}
                </Text>
                <Text style={styles.recordMeta}>
                  prompt / completion tokens：{record.promptTokens} / {record.completionTokens}
                  {record.engine === 'local'
                    ? ` · 加载 ${record.modelLoadMs !== undefined ? formatDuration(record.modelLoadMs) : '—'} · 内存 ${
                        record.memoryMb !== undefined ? formatMegabytes(record.memoryMb) : '未采集'
                      }`
                    : ''}
                </Text>
                <Text style={styles.recordMeta}>
                  设备：{record.device.modelName} · {record.device.osName} {record.device.osVersion}
                </Text>
              </View>
            ))
          )}
        </View>

        <Pressable
          disabled={!hasData || loading}
          onPress={handleClear}
          style={[styles.clearButton, (!hasData || loading) && styles.buttonDisabled]}
        >
          <Text style={styles.clearButtonText}>清空基准数据</Text>
        </Pressable>
        <Text style={styles.footnote}>
          内存口径：端侧请求完成后由本地原生模块读取进程常驻内存（iOS resident_size / Android
          VmRSS），包含模型与 App 本体的常驻页；读取不到时标注「未采集」，不做估算。
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  title: { fontSize: 22, fontWeight: '700', color: '#101828' },
  subtitle: { fontSize: 14, lineHeight: 21, color: '#667085' },
  deviceBox: {
    backgroundColor: '#EFF8FF',
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  deviceText: { fontSize: 12, lineHeight: 18, color: '#175CD3' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E4E7EC',
    borderRadius: 14,
    padding: 14,
    gap: 6,
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: '#101828' },
  metaText: { fontSize: 12, lineHeight: 18, color: '#667085' },
  statLine: { fontSize: 13, lineHeight: 20, color: '#344054' },
  emptySmall: { fontSize: 13, lineHeight: 20, color: '#98A2B3' },
  comparePrompt: {
    borderTopWidth: 1,
    borderTopColor: '#F2F4F7',
    paddingTop: 8,
    gap: 4,
  },
  promptText: { fontSize: 13, fontWeight: '600', color: '#101828' },
  paramRow: { gap: 2, paddingLeft: 4 },
  paramLabel: { fontSize: 12, color: '#175CD3' },
  paramMeta: { fontSize: 12, lineHeight: 18, color: '#475467' },
  listText: { fontSize: 12, lineHeight: 18, color: '#475467' },
  recordItem: {
    borderTopWidth: 1,
    borderTopColor: '#F2F4F7',
    paddingTop: 8,
    gap: 2,
  },
  recordHead: { fontSize: 12, fontWeight: '600', color: '#344054' },
  recordPrompt: { fontSize: 12, color: '#101828' },
  recordMeta: { fontSize: 11, lineHeight: 17, color: '#667085' },
  clearButton: {
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  clearButtonText: { fontSize: 14, fontWeight: '600', color: '#B42318' },
  buttonDisabled: { opacity: 0.5 },
  footnote: { fontSize: 12, lineHeight: 18, color: '#98A2B3' },
});
