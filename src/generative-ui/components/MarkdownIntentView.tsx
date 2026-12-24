/**
 * markdown 意图组件：渲染普通回复与结构化回落原文的 Markdown 内容。
 * 使用 PRD 第 2 节选型 react-native-markdown-display，不发起网络请求。
 */

import Markdown from 'react-native-markdown-display';
import { StyleSheet, View } from 'react-native';

import type { UIIntent } from '../protocol';

type MarkdownIntent = Extract<UIIntent, { type: 'markdown' }>;

const markdownStyles = StyleSheet.create({
  body: { color: '#101828', fontSize: 16, lineHeight: 25 },
  heading1: { fontSize: 20, fontWeight: '700', color: '#101828', marginTop: 8, marginBottom: 4 },
  heading2: { fontSize: 18, fontWeight: '700', color: '#101828', marginTop: 8, marginBottom: 4 },
  heading3: { fontSize: 16, fontWeight: '700', color: '#101828', marginTop: 6, marginBottom: 2 },
  paragraph: { marginTop: 0, marginBottom: 8 },
  bullet_list: { marginBottom: 8 },
  ordered_list: { marginBottom: 8 },
  list_item: { marginVertical: 2 },
  code_inline: {
    backgroundColor: '#F2F4F7',
    borderRadius: 4,
    paddingHorizontal: 4,
    fontFamily: 'Menlo',
    fontSize: 14,
    color: '#344054',
  },
  fence: {
    backgroundColor: '#F2F4F7',
    borderRadius: 8,
    padding: 10,
    fontFamily: 'Menlo',
    fontSize: 13,
    color: '#344054',
  },
  code_block: {
    backgroundColor: '#F2F4F7',
    borderRadius: 8,
    padding: 10,
    fontFamily: 'Menlo',
    fontSize: 13,
    color: '#344054',
  },
  blockquote: {
    backgroundColor: '#F9FAFB',
    borderLeftWidth: 3,
    borderLeftColor: '#D0D5DD',
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 8,
  },
  link: { color: '#175CD3' },
});

export function MarkdownIntentView({ intent }: { intent: MarkdownIntent }) {
  return (
    <View style={styles.container}>
      <Markdown style={markdownStyles}>{intent.content}</Markdown>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch' },
});
