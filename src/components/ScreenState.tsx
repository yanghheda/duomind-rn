/** 统一的页面状态展示，避免下载、加载或引擎异常形成白屏。 */

import { StyleSheet, Text, View } from 'react-native';

interface ErrorBannerProps {
  message: string | null;
}

export function ErrorBanner({ message }: ErrorBannerProps) {
  if (!message) {
    return null;
  }
  return (
    <View accessibilityRole="alert" style={styles.errorBox}>
      <Text style={styles.errorTitle}>出现问题</Text>
      <Text selectable style={styles.errorText}>{message}</Text>
    </View>
  );
}

interface NoticeBannerProps {
  message: string | null;
}

export function NoticeBanner({ message }: NoticeBannerProps) {
  if (!message) {
    return null;
  }
  return (
    <View style={styles.noticeBox}>
      <Text style={styles.noticeText}>{message}</Text>
    </View>
  );
}

export function PlaceholderPanel({ title, description }: { title: string; description: string }) {
  return (
    <View style={styles.placeholder}>
      <Text style={styles.placeholderTitle}>{title}</Text>
      <Text style={styles.placeholderText}>{description}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  errorBox: {
    borderWidth: 1,
    borderColor: '#D92D20',
    backgroundColor: '#FEF3F2',
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  errorTitle: {
    color: '#B42318',
    fontWeight: '700',
    fontSize: 14,
  },
  errorText: {
    color: '#7A271A',
    fontSize: 13,
    lineHeight: 19,
  },
  noticeBox: {
    backgroundColor: '#EFF8FF',
    borderRadius: 10,
    padding: 12,
  },
  noticeText: {
    color: '#175CD3',
    fontSize: 13,
    lineHeight: 19,
  },
  placeholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  placeholderTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#101828',
  },
  placeholderText: {
    fontSize: 14,
    color: '#667085',
    textAlign: 'center',
    lineHeight: 21,
  },
});
