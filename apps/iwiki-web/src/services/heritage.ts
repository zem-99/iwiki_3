import { request, getToken } from '@/services/api';
import { apiUrl } from '@/config/api-base';

export interface HeritagePlan {
  id: string;
  title: string;
  activity_type: string;
  host_dept: string;
  file_id: string;
  package_id: string | null;
  author_id: string | null;
  author_name?: string;
  created_at: string;
  updated_at: string;
}

export interface HeritageMethodType {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
}

export interface HeritageMethod {
  id: string;
  title: string;
  type_id: string;
  file_id: string;
  package_id: string | null;
  author_id: string | null;
  author_name?: string;
  created_at: string;
  updated_at: string;
}

export interface HeritageNote {
  id: string;
  title: string;
  content: string;
  author_id: string | null;
  author_name?: string;
  created_at: string;
  updated_at: string;
}

export interface HeritageMedia {
  id: string;
  activity_type: string;
  host_dept: string;
  activity_name: string;
  media_type: 'image' | 'video';
  file_id: string;
  package_id: string | null;
  author_id: string | null;
  author_name?: string;
  created_at: string;
  updated_at: string;
}

function uploadFile(file: File, onProgress?: (p: number) => void): Promise<{ id: string; filename: string; url: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl('/uploads/file'));
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
      };
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('parse error'));
        }
      } else {
        reject(new Error(`upload failed: ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error('network'));
    xhr.send(file);
  });
}

export const heritageApi = {
  uploadFile,

  getPlans() {
    return request<{ items: HeritagePlan[] }>('/heritage/plans');
  },
  getPlansByActivity(type: string) {
    return request<{ items: HeritagePlan[] }>(`/heritage/plans/by-activity/${encodeURIComponent(type)}`);
  },
  getPlansByDept(dept: string) {
    return request<{ items: HeritagePlan[] }>(`/heritage/plans/by-dept/${encodeURIComponent(dept)}`);
  },
  createPlan(body: {
    title: string; activity_type: string; host_dept: string; file_id: string; package_id?: string;
  }) {
    return request<{ item: HeritagePlan }>('/heritage/plans', {
      method: 'POST', body: JSON.stringify(body),
    });
  },
  deletePlan(id: string) {
    return request<{ ok: boolean }>(`/heritage/plans/${id}`, { method: 'DELETE' });
  },

  getMethodTypes() {
    return request<{ items: HeritageMethodType[] }>('/heritage/methods/types');
  },
  createMethodType(name: string) {
    return request<{ item: HeritageMethodType }>('/heritage/methods/types', {
      method: 'POST', body: JSON.stringify({ name }),
    });
  },
  deleteMethodType(id: string) {
    return request<{ ok: boolean }>(`/heritage/methods/types/${id}`, { method: 'DELETE' });
  },
  getMethods() {
    return request<{ items: HeritageMethod[] }>('/heritage/methods');
  },
  getMethodsByType(typeId: string) {
    return request<{ items: HeritageMethod[] }>(`/heritage/methods/by-type/${typeId}`);
  },
  createMethod(body: { title: string; type_id: string; file_id: string; package_id?: string }) {
    return request<{ item: HeritageMethod }>('/heritage/methods', {
      method: 'POST', body: JSON.stringify(body),
    });
  },
  deleteMethod(id: string) {
    return request<{ ok: boolean }>(`/heritage/methods/${id}`, { method: 'DELETE' });
  },

  getNotes() {
    return request<{ items: HeritageNote[] }>('/heritage/notes');
  },
  createNote(body: { title: string; content?: string }) {
    return request<{ item: HeritageNote }>('/heritage/notes', {
      method: 'POST', body: JSON.stringify(body),
    });
  },
  updateNote(id: string, body: { title?: string; content?: string }) {
    return request<{ item: HeritageNote }>(`/heritage/notes/${id}`, {
      method: 'PUT', body: JSON.stringify(body),
    });
  },
  deleteNote(id: string) {
    return request<{ ok: boolean }>(`/heritage/notes/${id}`, { method: 'DELETE' });
  },

  getMedia() {
    return request<{ items: HeritageMedia[] }>('/heritage/media');
  },
  getMediaByActivity(type: string) {
    return request<{ items: HeritageMedia[] }>(`/heritage/media/by-activity/${encodeURIComponent(type)}`);
  },
  getMediaByDept(dept: string) {
    return request<{ items: HeritageMedia[] }>(`/heritage/media/by-dept/${encodeURIComponent(dept)}`);
  },
  getMediaByActivityName(type: string, name: string) {
    return request<{ items: HeritageMedia[] }>(
      `/heritage/media/by-activity-name/${encodeURIComponent(type)}/${encodeURIComponent(name)}`
    );
  },
  createMedia(body: {
    activity_type: string; host_dept: string; activity_name: string;
    media_type: 'image' | 'video'; file_id: string; package_id?: string;
  }) {
    return request<{ item: HeritageMedia }>('/heritage/media', {
      method: 'POST', body: JSON.stringify(body),
    });
  },
  deleteMedia(id: string) {
    return request<{ ok: boolean }>(`/heritage/media/${id}`, { method: 'DELETE' });
  },
};

export function fileUrl(fileId: string | null | undefined): string {
  if (!fileId) return '';
  if (fileId.startsWith('http://') || fileId.startsWith('https://')) return fileId;
  return apiUrl(`/uploads/files/${fileId}`);
}