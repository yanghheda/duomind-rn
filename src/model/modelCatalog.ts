/**
 * 端侧模型清单：只描述真实可下载的 GGUF 来源，不包含任何实测性能数据。
 * 模型文件运行时下载，不随 App 打包。
 */

export interface ModelDefinition {
  id: string;
  displayName: string;
  quantization: string;
  fileName: string;
  /** 模型版本号，参与本地版本目录路径与升级隔离。 */
  version: string;
  /** 精确文件字节数，用于下载完成后的快速大小校验。 */
  sizeBytes: number;
  /** HuggingFace LFS 元数据中的 SHA-256，用于下载完成后的完整性校验。 */
  sha256: string;
  /** HuggingFace 仓库路径，用于版本目录与来源展示。 */
  repository: string;
  /** hf-mirror 文件直链，可在模型页编辑为其他兼容地址。 */
  defaultDownloadUrl: string;
}

const MIRROR_ORIGIN = 'https://hf-mirror.com';

function buildMirrorUrl(repository: string, fileName: string): string {
  return `${MIRROR_ORIGIN}/${repository}/resolve/main/${fileName}`;
}

export const MODEL_CATALOG: readonly ModelDefinition[] = [
  {
    id: 'qwen3.5-2b-q4km',
    displayName: 'Qwen3.5-2B（主力）',
    quantization: 'Q4_K_M',
    fileName: 'Qwen3.5-2B-Q4_K_M.gguf',
    version: '1.0.0',
    sizeBytes: 1280835840,
    sha256: 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223',
    repository: 'unsloth/Qwen3.5-2B-GGUF',
    defaultDownloadUrl: buildMirrorUrl(
      'unsloth/Qwen3.5-2B-GGUF',
      'Qwen3.5-2B-Q4_K_M.gguf',
    ),
  },
  {
    id: 'qwen3-1.7b-q4km',
    displayName: 'Qwen3-1.7B（低端兜底）',
    quantization: 'Q4_K_M',
    fileName: 'Qwen3-1.7B-Q4_K_M.gguf',
    version: '1.0.0',
    sizeBytes: 1107409472,
    sha256: 'b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897',
    repository: 'unsloth/Qwen3-1.7B-GGUF',
    defaultDownloadUrl: buildMirrorUrl(
      'unsloth/Qwen3-1.7B-GGUF',
      'Qwen3-1.7B-Q4_K_M.gguf',
    ),
  },
] as const;

export const DEFAULT_MODEL = MODEL_CATALOG[0];

export function findModelById(modelId: string): ModelDefinition | undefined {
  return MODEL_CATALOG.find((model) => model.id === modelId);
}
