// 传承库前端集成测试专用 SlMarkdownView 替身：只渲染纯文本，保持测试hermetic。
import { defineComponent, h } from 'vue';

export const SlMarkdownView = defineComponent({
  name: 'SlMarkdownView',
  props: { content: { type: String, default: '' } },
  setup(props) {
    return () => h('div', { class: 'md-stub' }, props.content);
  },
});

export function setFileBasePath(_path: string): void {}
