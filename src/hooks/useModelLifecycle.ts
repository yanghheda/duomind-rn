/**
 * 前后台模型生命周期：进入后台时停止生成并释放端侧模型，回到前台时自动恢复此前驻留的模型。
 * 仅在此处监听 AppState，不直接接触 llama.rn。
 */

import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { useChatStore } from '../store/useChatStore';
import { useModelStore } from '../store/useModelStore';
import { getErrorMessage } from '../utils/errors';

export function useModelLifecycle(): void {
  const lastAppStateRef = useRef<string | null>(AppState.currentState ?? null);
  const backgroundTaskRef = useRef(false);
  const restoreRequestedRef = useRef(false);

  useEffect(() => {
    let mounted = true;

    const reportError = (error: unknown): void => {
      if (!mounted) {
        return;
      }
      useModelStore.setState({ error: getErrorMessage(error) });
    };

    const runRestore = (): void => {
      if (!mounted) {
        return;
      }
      void useModelStore.getState().restoreAfterForeground().catch(reportError);
    };

    const handleBackground = async (): Promise<void> => {
      if (backgroundTaskRef.current) {
        return;
      }
      backgroundTaskRef.current = true;
      restoreRequestedRef.current = false;
      try {
        // 先停止进行中的生成（幂等），再释放端侧模型。
        await useChatStore.getState().stop();
        if (!mounted) {
          return;
        }
        await useModelStore.getState().releaseForBackground();
      } catch (error) {
        reportError(error);
      } finally {
        backgroundTaskRef.current = false;
        if (restoreRequestedRef.current) {
          restoreRequestedRef.current = false;
          // 只有确实回到前台时才恢复，避免后台释放完成后又在后台加载模型。
          if (lastAppStateRef.current === 'active') {
            runRestore();
          }
        }
      }
    };

    const handleForeground = (): void => {
      if (backgroundTaskRef.current) {
        // 后台释放尚未结算，等它完成后再尝试恢复。
        restoreRequestedRef.current = true;
        return;
      }
      runRestore();
    };

    const subscription = AppState.addEventListener('change', (nextState) => {
      const previous = lastAppStateRef.current;
      if (nextState === previous) {
        return;
      }
      lastAppStateRef.current = nextState;
      if (nextState === 'background') {
        void handleBackground();
        return;
      }
      if (nextState === 'active' && (previous === 'background' || previous === 'inactive')) {
        handleForeground();
      }
    });

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
}
