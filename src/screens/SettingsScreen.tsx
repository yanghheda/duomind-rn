/**
 * 设置页：配置 OpenAI 兼容云端端点、模型名与 API Key，并展示/切换当前手动引擎。
 * API Key 只存系统安全存储（Keychain/Keystore），页面与代码中不记录明文日志。
 */

import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorBanner, NoticeBanner } from '../components/ScreenState';
import type { CloudConfig } from '../engines/types';
import { BAILIAN_ENDPOINT, DEFAULT_CLOUD_MODEL } from '../services/settingsStorage';
import { useChatStore } from '../store/useChatStore';
import { useSettingsStore, type EngineMode } from '../store/useSettingsStore';

const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_MODEL = 'deepseek-chat';

const ENGINE_MODE_OPTIONS: readonly { value: EngineMode; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'local', label: '端侧' },
  { value: 'cloud', label: '云端' },
];

const ENGINE_MODE_HINT: Record<EngineMode, string> = {
  auto: '对话页按隐私、网络、任务复杂度与设备能力自动选择引擎，失败时自动降级一次。',
  local: '对话页强制优先使用端侧引擎（手动指定）；不可用时按路由矩阵回落。',
  cloud: '对话页强制优先使用云端引擎（手动指定）；不可用时按路由矩阵回落。',
};

interface Preset {
  label: string;
  endpoint: string;
  model: string;
}

const PRESETS: readonly Preset[] = [
  { label: '百炼预设', endpoint: BAILIAN_ENDPOINT, model: DEFAULT_CLOUD_MODEL },
  { label: 'DeepSeek 预设', endpoint: DEEPSEEK_ENDPOINT, model: DEEPSEEK_MODEL },
];

/** 仅在配置已完成首次加载后挂载，草稿状态以加载结果初始化，避免在 effect 中同步 setState。 */
function SettingsForm({ initialConfig }: { initialConfig: CloudConfig }) {
  const engineMode = useSettingsStore((state) => state.engineMode);
  const saving = useSettingsStore((state) => state.saving);
  const error = useSettingsStore((state) => state.error);
  const notice = useSettingsStore((state) => state.notice);
  const saveCloudConfig = useSettingsStore((state) => state.saveCloudConfig);
  const clearApiKey = useSettingsStore((state) => state.clearApiKey);
  const setEngineMode = useSettingsStore((state) => state.setEngineMode);
  const clearFeedback = useSettingsStore((state) => state.clearFeedback);
  const isGenerating = useChatStore((state) => state.isGenerating);

  const [endpoint, setEndpoint] = useState(initialConfig.endpoint);
  const [model, setModel] = useState(initialConfig.model);
  const [apiKey, setApiKey] = useState(initialConfig.apiKey);
  const [keyVisible, setKeyVisible] = useState(false);
  const [savedReady, setSavedReady] = useState(
    initialConfig.endpoint.trim().length > 0 &&
      initialConfig.model.trim().length > 0 &&
      initialConfig.apiKey.trim().length > 0,
  );

  const handlePreset = (preset: Preset) => {
    setEndpoint(preset.endpoint);
    setModel(preset.model);
    clearFeedback();
  };

  const handleSave = async () => {
    const ok = await saveCloudConfig({ endpoint, model, apiKey });
    if (ok) {
      setEndpoint(endpoint.trim());
      setModel(model.trim());
      setApiKey(apiKey.trim());
      setSavedReady(true);
    }
  };

  const handleClearKey = async () => {
    await clearApiKey();
    setApiKey('');
    setKeyVisible(false);
    setSavedReady(false);
  };

  const handleModeChange = (mode: EngineMode) => {
    if (isGenerating || engineMode === mode) {
      return;
    }
    void setEngineMode(mode);
  };

  return (
    <>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>当前对话引擎</Text>
        <View style={styles.segmentRow}>
          {ENGINE_MODE_OPTIONS.map((option) => {
            const isActive = engineMode === option.value;
            return (
              <Pressable
                key={option.value}
                disabled={isGenerating}
                onPress={() => handleModeChange(option.value)}
                style={[
                  styles.segment,
                  isActive && styles.segmentActive,
                  isGenerating && styles.segmentDisabled,
                ]}
              >
                <Text style={[styles.segmentText, isActive && styles.segmentTextActive]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.metaText}>
          {isGenerating ? '正在生成中，暂不能切换引擎。' : ENGINE_MODE_HINT[engineMode]}
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>云端配置</Text>
        <View style={styles.statusRow}>
          <View style={[styles.statusDot, savedReady ? styles.dotReady : styles.dotIdle]} />
          <Text style={styles.statusText}>
            {savedReady ? '云端配置已就绪' : '云端配置未完成（需要端点、模型与 API Key）'}
          </Text>
        </View>

        <Text style={styles.label}>云端端点 URL</Text>
        <TextInput
          value={endpoint}
          onChangeText={setEndpoint}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="https://.../chat/completions"
          placeholderTextColor="#98A2B3"
          style={styles.input}
        />

        <Text style={styles.label}>模型名</Text>
        <TextInput
          value={model}
          onChangeText={setModel}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="例如 qwen4-35b-a3b"
          placeholderTextColor="#98A2B3"
          style={styles.input}
        />

        <Text style={styles.label}>API Key</Text>
        <View style={styles.keyRow}>
          <TextInput
            value={apiKey}
            onChangeText={setApiKey}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry={!keyVisible}
            placeholder="输入云端 API Key"
            placeholderTextColor="#98A2B3"
            style={[styles.input, styles.keyInput]}
          />
          <Pressable
            onPress={() => setKeyVisible((visible) => !visible)}
            style={styles.toggleButton}
            hitSlop={8}
          >
            <Text style={styles.toggleText}>{keyVisible ? '隐藏' : '显示'}</Text>
          </Pressable>
        </View>

        <View style={styles.presetRow}>
          {PRESETS.map((preset) => (
            <Pressable
              key={preset.label}
              onPress={() => handlePreset(preset)}
              style={styles.presetButton}
            >
              <Text style={styles.presetText}>{preset.label}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.actionRow}>
          <Pressable
            disabled={saving}
            onPress={() => void handleSave()}
            style={[styles.primaryButton, saving && styles.buttonDisabled]}
          >
            <Text style={styles.primaryText}>{saving ? '保存中…' : '保存配置'}</Text>
          </Pressable>
          <Pressable
            disabled={saving}
            onPress={() => void handleClearKey()}
            style={[styles.secondaryButton, saving && styles.buttonDisabled]}
          >
            <Text style={styles.secondaryText}>清除 API Key</Text>
          </Pressable>
        </View>
      </View>

      <ErrorBanner message={error} />
      <NoticeBanner message={notice} />

      <Text style={styles.footnote}>
        请求使用 OpenAI 兼容协议（stream: true，带 stream_options.include_usage），逐段流式解析
        SSE；只有服务端返回 usage 时才展示真实 token 数与速度。路由决策、引擎徽标与双向降级已接入，
        生成式 UI 在 M5 接入，Benchmark 落库在 M6 接入。
      </Text>
    </>
  );
}

export default function SettingsScreen() {
  const cloudConfig = useSettingsStore((state) => state.cloudConfig);
  const hydrated = useSettingsStore((state) => state.hydrated);
  const loading = useSettingsStore((state) => state.loading);
  const loadSettings = useSettingsStore((state) => state.loadSettings);

  useEffect(() => {
    if (!hydrated && !loading) {
      void loadSettings();
    }
  }, [hydrated, loading, loadSettings]);

  return (
    <SafeAreaView edges={['bottom']} style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>设置</Text>
          <Text style={styles.subtitle}>
            云端直连 OpenAI 兼容协议端点；API Key 仅保存在系统安全存储，不写入代码或明文配置。
          </Text>

          {hydrated ? (
            <SettingsForm initialConfig={cloudConfig} />
          ) : (
            <View style={styles.loadingRow}>
              <ActivityIndicator color="#175CD3" size="small" />
              <Text style={styles.metaText}>正在读取云端配置…</Text>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  container: { flex: 1 },
  content: { padding: 16, gap: 16, paddingBottom: 32 },
  title: { fontSize: 22, fontWeight: '700', color: '#101828' },
  subtitle: { fontSize: 14, lineHeight: 21, color: '#667085' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  section: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E4E7EC',
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#101828' },
  segmentRow: { flexDirection: 'row', gap: 8 },
  segment: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  segmentActive: { backgroundColor: '#175CD3', borderColor: '#175CD3' },
  segmentDisabled: { opacity: 0.5 },
  segmentText: { fontSize: 14, fontWeight: '600', color: '#344054' },
  segmentTextActive: { color: '#FFFFFF' },
  metaText: { fontSize: 12, lineHeight: 18, color: '#667085' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  dotReady: { backgroundColor: '#12B76A' },
  dotIdle: { backgroundColor: '#98A2B3' },
  statusText: { flex: 1, fontSize: 13, color: '#475467' },
  label: { fontSize: 13, fontWeight: '600', color: '#344054' },
  input: {
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#101828',
  },
  keyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  keyInput: { flex: 1 },
  toggleButton: {
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  toggleText: { fontSize: 13, fontWeight: '600', color: '#175CD3' },
  presetRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  presetButton: {
    borderWidth: 1,
    borderColor: '#B2CCFF',
    backgroundColor: '#EFF8FF',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  presetText: { fontSize: 13, fontWeight: '600', color: '#175CD3' },
  actionRow: { flexDirection: 'row', gap: 10 },
  primaryButton: {
    flex: 1,
    backgroundColor: '#175CD3',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryText: { color: '#B42318', fontSize: 14, fontWeight: '600' },
  buttonDisabled: { opacity: 0.5 },
  footnote: { fontSize: 12, lineHeight: 18, color: '#98A2B3' },
});
