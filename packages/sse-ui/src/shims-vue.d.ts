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

/** Vite 的「内联 worker」导入（vite/client 只声明了 ?worker，没覆盖 &inline） */
declare module '*?worker&inline' {
  const workerConstructor: new () => Worker;
  export default workerConstructor;
}
