/** 模型页：下载地址、真实进度、暂停/继续/取消下载、SHA-256 校验提示与加载/卸载控制。 */

import { useEffect } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorBanner, NoticeBanner } from '../components/ScreenState';
import { MODEL_CATALOG } from '../model/modelCatalog';
import { useModelStore } from '../store/useModelStore';
import { formatBytes, formatPercent } from '../utils/format';

export default function ModelScreen() {
  const selectedModelId = useModelStore((state) => state.selectedModelId);
  const downloadUrl = useModelStore((state) => state.downloadUrl);
  const phase = useModelStore((state) => state.phase);
  const progress = useModelStore((state) => state.progress);
  const downloadedModelIds = useModelStore((state) => state.downloadedModelIds);
  const loadedModelId = useModelStore((state) => state.loadedModelId);
  const error = useModelStore((state) => state.error);
  const notice = useModelStore((state) => state.notice);
  const selectModel = useModelStore((state) => state.selectModel);
  const updateDownloadUrl = useModelStore((state) => state.updateDownloadUrl);
  const refreshDownloadedModels = useModelStore((state) => state.refreshDownloadedModels);
  const downloadSelectedModel = useModelStore((state) => state.downloadSelectedModel);
  const pauseDownload = useModelStore((state) => state.pauseDownload);
  const resumeDownload = useModelStore((state) => state.resumeDownload);
  const cancelDownload = useModelStore((state) => state.cancelDownload);
  const loadSelectedModel = useModelStore((state) => state.loadSelectedModel);
  const cancelLoad = useModelStore((state) => state.cancelLoad);
  const unloadModel = useModelStore((state) => state.unloadModel);

  useEffect(() => {
    void refreshDownloadedModels();
  }, [refreshDownloadedModels]);

  const isDownloading = phase === 'downloading';
  const isVerifying = phase === 'verifying';
  const isPaused = phase === 'paused';
  const isLoading = phase === 'loading';
  const isDownloadBusy = isDownloading || isVerifying || isPaused;
  const isBusy = isDownloadBusy || isLoading || phase === 'releasing';
  const isLoaded = loadedModelId === selectedModelId && phase === 'loaded';
  const isDownloaded = downloadedModelIds.includes(selectedModelId);
  const displayedFraction = isVerifying ? 1 : progress.fraction;

  return (
    <SafeAreaView edges={['bottom']} style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>端侧模型</Text>
        <Text style={styles.subtitle}>
          运行时从 hf-mirror 下载 GGUF 到应用文档目录，不打包进 App。
        </Text>

        <View style={styles.modelList}>
          {MODEL_CATALOG.map((model) => {
            const selected = model.id === selectedModelId;
            const downloaded = downloadedModelIds.includes(model.id);
            const loaded = loadedModelId === model.id;
            return (
              <Pressable
                key={model.id}
                disabled={isBusy || loadedModelId !== null}
                onPress={() => selectModel(model.id)}
                style={[styles.modelCard, selected && styles.modelCardSelected]}
              >
                <View style={styles.modelHeader}>
                  <Text style={styles.modelName}>{model.displayName}</Text>
                  <Text style={styles.modelBadge}>
                    {loaded ? '已加载' : downloaded ? '已下载' : model.quantization}
                  </Text>
                </View>
                <Text style={styles.modelMeta}>
                  {model.quantization} · {formatBytes(model.sizeBytes)} · v{model.version}
                </Text>
                <Text style={styles.modelRepo}>{model.repository}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.label}>GGUF 下载地址</Text>
        <TextInput
          value={downloadUrl}
          onChangeText={updateDownloadUrl}
          editable={!isBusy && !isLoaded}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={styles.input}
          placeholder="https://hf-mirror.com/..."
        />

        {isDownloadBusy ? (
          <View style={styles.progressBox}>
            <View style={styles.progressTrack}>
              <View
                style={[styles.progressFill, { width: `${Math.max(2, displayedFraction * 100)}%` }]}
              />
            </View>
            <Text style={styles.progressText}>
              {formatPercent(displayedFraction)} · {formatBytes(progress.writtenBytes)}
              {progress.totalBytes > 0 ? ` / ${formatBytes(progress.totalBytes)}` : ''}
            </Text>

            {isVerifying ? (
              <View style={styles.verifyingRow}>
                <ActivityIndicator color="#175CD3" />
                <Text style={styles.progressText}>正在进行 SHA-256 校验…</Text>
              </View>
            ) : null}

            {isDownloading ? (
              <View style={styles.buttonRow}>
                <Pressable
                  style={[styles.button, styles.secondaryButton, styles.flexButton]}
                  onPress={() => void pauseDownload()}
                >
                  <Text style={styles.secondaryText}>暂停下载</Text>
                </Pressable>
                <Pressable
                  style={[styles.button, styles.secondaryButton, styles.flexButton]}
                  onPress={() => void cancelDownload()}
                >
                  <Text style={styles.secondaryText}>取消下载</Text>
                </Pressable>
              </View>
            ) : null}

            {isPaused ? (
              <View style={styles.buttonRow}>
                <Pressable
                  style={[styles.button, styles.primaryButton, styles.flexButton]}
                  onPress={() => void resumeDownload()}
                >
                  <Text style={styles.primaryText}>继续下载</Text>
                </Pressable>
                <Pressable
                  style={[styles.button, styles.secondaryButton, styles.flexButton]}
                  onPress={() => void cancelDownload()}
                >
                  <Text style={styles.secondaryText}>取消下载</Text>
                </Pressable>
              </View>
            ) : null}

            {isVerifying ? (
              <Pressable
                style={[styles.button, styles.secondaryButton]}
                onPress={() => void cancelDownload()}
              >
                <Text style={styles.secondaryText}>取消下载</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {isLoading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color="#175CD3" />
            <Text style={styles.loadingText}>正在初始化 llama.cpp，首次加载可能需要数十秒。</Text>
            <Pressable onPress={() => void cancelLoad()} style={styles.textButton}>
              <Text style={styles.textButtonLabel}>取消加载</Text>
            </Pressable>
          </View>
        ) : null}

        {!isBusy && !isLoaded && !isDownloaded && !isDownloadBusy ? (
          <Pressable
            style={[styles.button, styles.primaryButton, isBusy && styles.buttonDisabled]}
            disabled={isBusy}
            onPress={() => void downloadSelectedModel()}
          >
            <Text style={styles.primaryText}>下载模型</Text>
          </Pressable>
        ) : null}

        {!isLoading && !isLoaded && isDownloaded && !isDownloadBusy ? (
          <Pressable
            style={[styles.button, styles.primaryButton, isBusy && styles.buttonDisabled]}
            disabled={isBusy}
            onPress={() => void loadSelectedModel()}
          >
            <Text style={styles.primaryText}>加载模型</Text>
          </Pressable>
        ) : null}

        {isLoaded ? (
          <Pressable
            style={[styles.button, styles.dangerButton, isBusy && styles.buttonDisabled]}
            disabled={isBusy}
            onPress={() => void unloadModel()}
          >
            <Text style={styles.dangerText}>释放模型</Text>
          </Pressable>
        ) : null}

        <Text style={styles.configText}>
          加载参数：n_gpu_layers=99、n_ctx=4096、KV Cache K/V=q8_0。{'\n'}
          {'当前为 S2：模型按 models/<模型ID>/<版本号>/ 版本目录存储；下载先写入 .part 临时文件，完成后校验文件大小与 SHA-256，校验失败会自动重新下载一次；支持暂停并从断点继续下载（重启 App 后仍可继续），取消下载会清理临时文件与恢复记录。'}
        </Text>

        <ErrorBanner message={error} />
        <NoticeBanner message={notice} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 20, gap: 14, paddingBottom: 40 },
  title: { fontSize: 28, fontWeight: '700', color: '#101828' },
  subtitle: { fontSize: 14, color: '#667085', lineHeight: 21 },
  modelList: { gap: 10 },
  modelCard: {
    borderWidth: 1,
    borderColor: '#E4E7EC',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    gap: 5,
  },
  modelCardSelected: { borderColor: '#175CD3', borderWidth: 2 },
  modelHeader: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  modelName: { fontSize: 16, fontWeight: '700', color: '#101828', flexShrink: 1 },
  modelBadge: { fontSize: 12, color: '#175CD3', fontWeight: '600' },
  modelMeta: { fontSize: 13, color: '#475467' },
  modelRepo: { fontSize: 12, color: '#98A2B3' },
  label: { fontSize: 14, fontWeight: '600', color: '#344054' },
  input: {
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: '#101828',
  },
  progressBox: { gap: 10 },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: '#EAECF0', overflow: 'hidden' },
  progressFill: { height: 8, backgroundColor: '#175CD3' },
  progressText: { fontSize: 13, color: '#475467' },
  verifyingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  buttonRow: { flexDirection: 'row', gap: 10 },
  flexButton: { flex: 1 },
  loadingRow: { gap: 10, alignItems: 'flex-start' },
  loadingText: { fontSize: 13, color: '#475467', lineHeight: 20 },
  button: { borderRadius: 10, paddingVertical: 13, alignItems: 'center' },
  primaryButton: { backgroundColor: '#175CD3' },
  primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  secondaryButton: { borderWidth: 1, borderColor: '#D0D5DD', backgroundColor: '#FFFFFF' },
  secondaryText: { color: '#344054', fontSize: 15, fontWeight: '600' },
  dangerButton: { borderWidth: 1, borderColor: '#FDA29B', backgroundColor: '#FEF3F2' },
  dangerText: { color: '#B42318', fontSize: 15, fontWeight: '700' },
  buttonDisabled: { opacity: 0.5 },
  textButton: { paddingVertical: 4 },
  textButtonLabel: { color: '#B42318', fontWeight: '600' },
  configText: { fontSize: 12, color: '#98A2B3', lineHeight: 18 },
});
