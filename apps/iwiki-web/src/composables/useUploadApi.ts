import { api, apiRequest } from '../services/api';

export interface UploadedFile {
  url: string;
  name: string;
  ext: string;
  size: number;
}

const extractExt = (name: string) => {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.substring(idx + 1).toLowerCase() : '';
};

export function useUploadApi() {
  const uploadFile = async (file: File): Promise<UploadedFile> => {
    const res = await api.uploadFile(file);
    return {
      url: res.url,
      name: res.name || file.name,
      ext: extractExt(file.name),
      size: file.size
    };
  };

  const uploadImage = async (file: File): Promise<UploadedFile> => {
    const res = await api.uploadImage(file);
    return {
      url: res.url,
      name: res.filename || file.name,
      ext: extractExt(file.name),
      size: file.size
    };
  };

  const uploadArchive = async (file: File): Promise<UploadedFile> => {
    return uploadFile(file);
  };

  return { uploadFile, uploadImage, uploadArchive };
}

export { apiRequest };