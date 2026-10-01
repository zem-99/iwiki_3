declare module 'sm-crypto' {
  interface Sm2 {
    generateKeyPairHex: () => { privateKey: string; publicKey: string };
    getPublicKeyFromPrivateKey: (privateKey: string) => string;
    doEncrypt: (data: string, publicKey: string, cipherMode?: number) => string;
    doDecrypt: (data: string, privateKey: string, cipherMode?: number) => string;
  }
  interface Sm4 {
    encrypt: (
      data: string,
      key: string,
      options?: { mode?: 'cbc' | 'ecb'; iv?: string; padding?: 'pkcs#5' | 'none' }
    ) => string;
    decrypt: (
      data: string,
      key: string,
      options?: { mode?: 'cbc' | 'ecb'; iv?: string; padding?: 'pkcs#5' | 'none' }
    ) => string;
  }
  const smCrypto: {
    sm2: Sm2;
    sm3: (data: string | number[]) => string;
    sm4: Sm4;
  };
  export default smCrypto;
}
