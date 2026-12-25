/**
 * 对话页：负责消息气泡、流式展示、输入发送/停止、路由徽标、指标呈现与生成式 UI 渲染。
 * 自动模式下由路由层决定端侧/云端，手动模式对应 manual_override；
 * 每条 assistant 消息展示最终引擎徽标与 route reason；结构化输出通过 GenerativeRenderer 渲染，
 * 解析失败时保留原文 Markdown 展示并提示。
 */

import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useRef, useState } from 'react';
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
import type { ScrollViewInstance, ViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EngineBadge } from '../components/EngineBadge';
import { ErrorBanner } from '../components/ScreenState';
import { GenerativeRenderer } from '../generative-ui/GenerativeRenderer';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useChatStore, type ChatMessageRecord } from '../store/useChatStore';
import { useModelStore } from '../store/useModelStore';
import { useSettingsStore, type EngineMode } from '../store/useSettingsStore';
import { formatDuration, formatTokensPerSecond } from '../utils/format';

type MainTabParamList = {
  对话: undefined;
  模型: undefined;
  基准: undefined;
  设置: undefined;
};

type ChatNavigation = BottomTabNavigationProp<MainTabParamList>;

const ENGINE_MODE_OPTIONS: readonly { value: EngineMode; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'local', label: '端侧' },
  { value: 'cloud', label: '云端' },
];

const EXAMPLE_PROMPTS: readonly { label: string; text: string }[] = [
  { label: '确认卡片', text: '记一笔午饭 35 元' },
  { label: '支出图表', text: '看看我这个月花了多少，生成支出图表' },
  { label: '天气卡片', text: '今天上海天气怎么样' },
  { label: '行程卡片', text: '帮我规划上海周末两日游' },
  { label: '列表卡片', text: '对比一下这两款耳机' },
  { label: 'Markdown', text: '用三句话解释 KV Cache' },
];

function formatFallbackDetail(message: ChatMessageRecord): string {
  const fallback = message.intentFallback;
  if (!fallback) {
    return '';
  }
  const details: string[] = [];
  const lastError = fallback.errors[fallback.errors.length - 1];
  if (lastError) {
    details.push(lastError.error);
  }
  if (fallback.fallbackError) {
    details.push(`降级失败：${fallback.fallbackError}`);
  }
  return details.length > 0 ? `：${details.join('；')}` : '';
}

function MessageBubble({ message }: { message: ChatMessageRecord }) {
  if (message.role === 'user') {
    return (
      <View style={styles.userBubble}>
        <Text selectable style={styles.userText}>
          {message.content}
        </Text>
      </View>
    );
  }
  if (message.role === 'system') {
    return null;
  }
  const isStreaming = message.status === 'streaming';
  const showStructuredPlaceholder = isStreaming && message.expectsStructured && !message.uiIntent;
  const showRawStructuredFallback =
    !isStreaming && message.expectsStructured && !message.uiIntent && message.content.length > 0;

  return (
    <View style={styles.assistantBubble}>
      {message.engine ? (
        <EngineBadge engine={message.engine} reason={message.reason} />
      ) : (
        <Text style={styles.roleLabel}>未完成路由</Text>
      )}
      {message.uiIntent ? (
        <GenerativeRenderer intent={message.uiIntent} />
      ) : showStructuredPlaceholder ? (
        <View style={styles.waitingRow}>
          <ActivityIndicator color="#175CD3" size="small" />
          <Text style={styles.placeholder}>正在生成结构化卡片…</Text>
        </View>
      ) : showRawStructuredFallback ? (
        <GenerativeRenderer intent={{ type: 'markdown', content: message.content }} />
      ) : message.content.length > 0 ? (
        <Text selectable style={styles.assistantText}>
          {message.content}
          {isStreaming ? <Text style={styles.cursor}>▍</Text> : null}
        </Text>
      ) : isStreaming ? (
        <View style={styles.waitingRow}>
          <ActivityIndicator color="#175CD3" size="small" />
          <Text style={styles.placeholder}>等待首个 token…</Text>
        </View>
      ) : null}
      {message.intentFallback ? (
        <Text style={styles.intentFallbackText}>
          结构化解析失败，已回退原文展示{formatFallbackDetail(message)}
        </Text>
      ) : null}
      {message.status === 'stopped' ? (
        <Text style={styles.stoppedText}>已停止，保留已生成内容。</Text>
      ) : null}
      {message.status === 'error' ? (
        <Text style={styles.messageError}>{message.error ?? '本次生成失败，请重试。'}</Text>
      ) : null}
      {message.metrics ? (
        <View style={styles.metricsBox}>
          <Text style={styles.metricsTitle}>本次真实采集</Text>
          <Text style={styles.metricsText}>TTFT：{formatDuration(message.metrics.ttftMs)}</Text>
          <Text style={styles.metricsText}>总耗时：{formatDuration(message.metrics.totalMs)}</Text>
          <Text style={styles.metricsText}>
            生成速度：{formatTokensPerSecond(message.metrics.tokensPerSec)}
          </Text>
          <Text style={styles.metricsText}>
            prompt / completion tokens：{message.metrics.promptTokens} /{' '}
            {message.metrics.completionTokens}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export default function ChatScreen() {
  const navigation = useNavigation<ChatNavigation>();
  const messages = useChatStore((state) => state.messages);
  const input = useChatStore((state) => state.input);
  const isGenerating = useChatStore((state) => state.isGenerating);
  const error = useChatStore((state) => state.error);
  const contextSummary = useChatStore((state) => state.contextSummary);
  const compressedMessageCount = useChatStore((state) => state.compressedMessageCount);
  const compressionNotice = useChatStore((state) => state.compressionNotice);
  const compressing = useChatStore((state) => state.compressing);
  const contextUsage = useChatStore((state) => state.contextUsage);
  const setInput = useChatStore((state) => state.setInput);
  const sendMessage = useChatStore((state) => state.sendMessage);
  const stop = useChatStore((state) => state.stop);
  const clearConversation = useChatStore((state) => state.clearConversation);
  const clearError = useChatStore((state) => state.clearError);
  const loadedModelId = useModelStore((state) => state.loadedModelId);
  const modelPhase = useModelStore((state) => state.phase);
  const cloudConfig = useSettingsStore((state) => state.cloudConfig);
  const engineMode = useSettingsStore((state) => state.engineMode);
  const setEngineMode = useSettingsStore((state) => state.setEngineMode);
  const network = useNetworkStatus();

  const scrollRef = useRef<ScrollViewInstance>(null);
  const rootRef = useRef<ViewInstance>(null);
  // 顶部导航 Header 高度未知，用根视图在窗口中的 Y 偏移作为键盘避让补偿，避免输入框被键盘遮挡。
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [summaryExpanded, setSummaryExpanded] = useState(false);

  const isLocalReady = loadedModelId !== null && modelPhase === 'loaded';
  const isCloudReady =
    cloudConfig.endpoint.trim().length > 0 &&
    cloudConfig.model.trim().length > 0 &&
    cloudConfig.apiKey.trim().length > 0;
  const isAuto = engineMode === 'auto';
  const isCloud = engineMode === 'cloud';
  const isReady = isAuto ? isLocalReady || isCloudReady : isCloud ? isCloudReady : isLocalReady;
  const canSend = input.trim().length > 0;
  const networkLabel = network === 'wifi' ? 'Wi-Fi' : network === 'cellular' ? '蜂窝' : '离线';

  let statusText: string;
  if (isAuto) {
    statusText = `自动路由 · 网络：${networkLabel} · 端侧${isLocalReady ? '已就绪' : '未加载'} · 云端${isCloudReady ? '已配置' : '未配置'}`;
  } else if (isCloud) {
    statusText = isCloudReady ? '云端配置已就绪' : '云端配置未完成';
  } else {
    statusText = isLocalReady ? '端侧模型已就绪' : '端侧模型未加载';
  }
  if (isGenerating) {
    statusText = `${statusText} · 正在生成…`;
  }
  if (compressing) {
    statusText = `${statusText} · 正在压缩早期上下文…`;
  } else if (contextUsage) {
    statusText = `${statusText} · 上下文 ${contextUsage.tokens}/${contextUsage.threshold} tokens（n_ctx ${contextUsage.nCtx}，${contextUsage.exact ? '分词器计数' : '估算'}）`;
  }
  const linkTarget: '模型' | '设置' = isAuto
    ? isLocalReady
      ? '设置'
      : '模型'
    : isCloud
      ? '设置'
      : '模型';
  const linkLabel = linkTarget === '设置' ? '去设置页' : '去模型页';

  const handleModeChange = (mode: EngineMode) => {
    if (isGenerating || engineMode === mode) {
      return;
    }
    void setEngineMode(mode);
  };

  const handleRootLayout = () => {
    rootRef.current?.measureInWindow((_x, y) => {
      setKeyboardOffset((current) => (Math.abs(current - y) < 1 ? current : y));
    });
  };

  const handleContentSizeChange = () => {
    scrollRef.current?.scrollToEnd({ animated: false });
  };

  return (
    <View ref={rootRef} style={styles.root} onLayout={handleRootLayout}>
      <SafeAreaView edges={['bottom']} style={styles.safeArea}>
        <KeyboardAvoidingView
          style={styles.container}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={keyboardOffset}
        >
          <View style={styles.header}>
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
            <View style={styles.statusRow}>
              <View style={[styles.dot, isReady ? styles.dotReady : styles.dotIdle]} />
              <Text style={styles.statusText}>{statusText}</Text>
              <Pressable onPress={() => navigation.navigate(linkTarget)} hitSlop={8}>
                <Text style={styles.linkText}>{linkLabel}</Text>
              </Pressable>
            </View>
          </View>

          {contextSummary ? (
            <View style={styles.compressionBox}>
              <Pressable
                onPress={() => setSummaryExpanded((expanded) => !expanded)}
                hitSlop={6}
                style={styles.compressionHeader}
              >
                <Text style={styles.compressionTitle}>
                  {compressionNotice ??
                    `已自动压缩早前 ${compressedMessageCount} 条消息为摘要（保留金额、日期等关键实体）。`}
                </Text>
                <Text style={styles.compressionToggle}>
                  {summaryExpanded ? '收起摘要' : '查看摘要'}
                </Text>
              </Pressable>
              {summaryExpanded ? (
                <Text selectable style={styles.compressionSummary}>
                  {contextSummary}
                </Text>
              ) : null}
            </View>
          ) : null}

          <ScrollView
            ref={scrollRef}
            style={styles.list}
            contentContainerStyle={[
              styles.messagesContent,
              messages.length === 0 ? styles.emptyContent : null,
            ]}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={handleContentSizeChange}
          >
            {messages.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyTitle}>
                  {isAuto ? '开始自动路由对话' : isCloud ? '开始云端对话' : '开始端侧对话'}
                </Text>
                <Text style={styles.emptyText}>
                  {isAuto
                    ? '自动模式会按隐私、网络、任务复杂度与设备能力选择端侧或云端引擎，失败时自动降级一次。'
                    : isCloud
                      ? '云端配置完成后可多轮对话，支持流式输出、随时停止与清空会话。'
                      : '模型加载后可离线多轮对话，支持流式输出、随时停止与清空会话。'}
                </Text>
                <View style={styles.exampleBox}>
                  <Text style={styles.exampleCaption}>快捷示例（点击直接发送，覆盖 6 种生成式 UI 组件）</Text>
                  <View style={styles.exampleRow}>
                    {EXAMPLE_PROMPTS.map((example) => (
                      <Pressable
                        key={example.label}
                        disabled={isGenerating}
                        onPress={() => void sendMessage(example.text)}
                        style={[styles.exampleChip, isGenerating && styles.exampleChipDisabled]}
                      >
                        <Text style={styles.exampleLabel}>{example.label}</Text>
                        <Text style={styles.exampleText}>{example.text}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </View>
            ) : (
              messages.map((message) => <MessageBubble key={message.id} message={message} />)
            )}
          </ScrollView>

          <View style={styles.footer}>
            <ErrorBanner message={error} />
            {error ? (
              <Pressable onPress={clearError} style={styles.clearErrorButton}>
                <Text style={styles.clearErrorText}>关闭错误提示</Text>
              </Pressable>
            ) : null}

            <View style={styles.inputRow}>
              <TextInput
                value={input}
                onChangeText={setInput}
                editable={!isGenerating}
                multiline
                placeholder={
                  isAuto
                    ? '输入消息，自动选择端侧或云端…'
                    : isCloud
                      ? '输入消息，云端模型流式回复…'
                      : '输入消息，端侧模型离线推理…'
                }
                placeholderTextColor="#98A2B3"
                style={styles.input}
              />
              {isGenerating ? (
                <Pressable
                  style={[styles.actionButton, styles.stopButton]}
                  onPress={() => void stop()}
                >
                  <Text style={styles.actionText}>停止生成</Text>
                </Pressable>
              ) : (
                <Pressable
                  style={[
                    styles.actionButton,
                    styles.sendButton,
                    canSend ? null : styles.sendButtonMuted,
                  ]}
                  onPress={() => void sendMessage()}
                >
                  <Text style={styles.actionText}>发送</Text>
                </Pressable>
              )}
            </View>

            {!isReady && !isGenerating ? (
              <Text style={styles.hintText}>
                {isAuto
                  ? '端侧模型未加载且云端配置未完成，发送前请先加载端侧模型或到设置页配置云端。'
                  : isCloud
                    ? '云端配置未完成，发送前请先到设置页填写端点、模型与 API Key。'
                    : '端侧模型未加载，发送前请先到模型页下载并加载。'}
              </Text>
            ) : null}

            {!isGenerating && messages.length > 0 ? (
              <Pressable style={styles.clearButton} onPress={clearConversation}>
                <Text style={styles.clearText}>清空对话</Text>
              </Pressable>
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F8FAFC' },
  safeArea: { flex: 1 },
  container: { flex: 1 },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E4E7EC',
  },
  segmentRow: { flexDirection: 'row', gap: 8 },
  segment: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 8,
    paddingVertical: 6,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  segmentActive: { backgroundColor: '#175CD3', borderColor: '#175CD3' },
  segmentDisabled: { opacity: 0.5 },
  segmentText: { fontSize: 13, fontWeight: '600', color: '#344054' },
  segmentTextActive: { color: '#FFFFFF' },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotReady: { backgroundColor: '#12B76A' },
  dotIdle: { backgroundColor: '#98A2B3' },
  statusText: { flex: 1, fontSize: 13, color: '#475467' },
  linkText: { fontSize: 13, color: '#175CD3', fontWeight: '600' },
  compressionBox: {
    marginHorizontal: 16,
    marginTop: 10,
    backgroundColor: '#FFFAEB',
    borderWidth: 1,
    borderColor: '#FEDF89',
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  compressionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  compressionTitle: { flex: 1, fontSize: 12, lineHeight: 18, color: '#B54708' },
  compressionToggle: { fontSize: 12, fontWeight: '600', color: '#175CD3' },
  compressionSummary: { fontSize: 12, lineHeight: 18, color: '#475467' },
  list: { flex: 1 },
  messagesContent: { padding: 16, gap: 12, paddingBottom: 24 },
  emptyContent: { flexGrow: 1, justifyContent: 'center' },
  emptyState: { alignItems: 'center', gap: 8, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: '#101828' },
  emptyText: { fontSize: 14, color: '#667085', textAlign: 'center', lineHeight: 21 },
  exampleBox: { marginTop: 8, width: '100%', gap: 8 },
  exampleCaption: { fontSize: 12, color: '#667085', textAlign: 'center' },
  exampleRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  exampleChip: {
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: '#FFFFFF',
    maxWidth: '100%',
  },
  exampleChipDisabled: { opacity: 0.5 },
  exampleLabel: { fontSize: 11, fontWeight: '700', color: '#175CD3' },
  exampleText: { fontSize: 12, color: '#344054', marginTop: 1 },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    backgroundColor: '#175CD3',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  userText: { color: '#FFFFFF', fontSize: 15, lineHeight: 22 },
  assistantBubble: {
    alignSelf: 'flex-start',
    maxWidth: '92%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E4E7EC',
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  roleLabel: { fontSize: 11, fontWeight: '700', color: '#98A2B3', letterSpacing: 0.4 },
  assistantText: { fontSize: 16, lineHeight: 25, color: '#101828' },
  cursor: { color: '#175CD3', fontSize: 16 },
  waitingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  placeholder: { fontSize: 14, lineHeight: 21, color: '#98A2B3' },
  stoppedText: { fontSize: 13, color: '#B54708' },
  intentFallbackText: { fontSize: 12, lineHeight: 18, color: '#B54708' },
  messageError: { fontSize: 13, lineHeight: 20, color: '#B42318' },
  metricsBox: { backgroundColor: '#F2F4F7', borderRadius: 10, padding: 10, gap: 4 },
  metricsTitle: { fontSize: 12, fontWeight: '700', color: '#344054', marginBottom: 2 },
  metricsText: { fontSize: 12, color: '#475467' },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: '#E4E7EC',
    backgroundColor: '#FFFFFF',
  },
  clearErrorButton: { alignSelf: 'flex-start' },
  clearErrorText: { color: '#B42318', fontSize: 13, fontWeight: '600' },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    lineHeight: 21,
    color: '#101828',
    textAlignVertical: 'top',
  },
  actionButton: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minWidth: 84,
    alignItems: 'center',
  },
  sendButton: { backgroundColor: '#175CD3' },
  sendButtonMuted: { backgroundColor: '#84ADEA' },
  stopButton: { backgroundColor: '#B42318' },
  actionText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  hintText: { fontSize: 12, color: '#B54708', lineHeight: 18 },
  clearButton: { alignSelf: 'flex-start', paddingVertical: 2 },
  clearText: { color: '#667085', fontSize: 13 },
});
