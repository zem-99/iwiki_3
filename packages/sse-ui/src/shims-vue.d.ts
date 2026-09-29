declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<object, object, unknown>;
  export default component;
}

// Vite 的 `?url` 资源导入（pdfjs worker 用）
declare module '*?url' {
  const src: string;
  export default src;
}
