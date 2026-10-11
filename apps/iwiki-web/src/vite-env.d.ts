/// <reference types="vite/client" />

/** 构建版本标识（vite.config.ts define 注入；排查「线上是哪版」直接看 window.__IWK_BUILD__） */
declare const __IWK_BUILD__: { commit: string; time: string };

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  readonly VITE_BASE_PATH?: string;
  readonly VITE_SUBDOMAIN_HOSTS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<object, object, unknown>;
  export default component;
}

declare module '@sse/ui/style.css';

declare module 'sm-crypto' {
  interface Sm2 {
    generateKeyPairHex: () => { privateKey: string; publicKey: string };
    getPublicKeyFromPrivateKey: (privateKey: string) => string;
    doEncrypt: (data: string, publicKey: string, cipherMode?: number) => string;
    doDecrypt: (data: string, privateKey: string, cipherMode?: number) => string;
  }
  const smCrypto: {
    sm2: Sm2;
    sm3: (data: string | number[]) => string;
    sm4: {
      encrypt: (data: string, key: string, options?: Record<string, unknown>) => string;
      decrypt: (data: string, key: string, options?: Record<string, unknown>) => string;
    };
  };
  export default smCrypto;
}
