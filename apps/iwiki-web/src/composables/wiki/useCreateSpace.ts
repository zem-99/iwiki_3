import { ref } from 'vue';
import { useWikiStore } from '@/stores/wiki';

export function useCreateSpace() {
  const wiki = useWikiStore();
  const showModal = ref(false);
  const name = ref('');

  function openModal() {
    showModal.value = true;
  }

  function closeModal() {
    showModal.value = false;
  }

  async function submit() {
    const trimmed = name.value.trim();
    if (!trimmed) {
      window.alert('请输入知识库名称');
      return;
    }
    if (/^(知识库|未命名知识库|新建知识库)$/u.test(trimmed)) {
      window.alert('请使用一个能区分内容的知识库名称');
      return;
    }
    // 多根空间：普通用户创建的是「私密个人知识库」；管理员创建共享知识库
    const visibility = wiki.isPlatformAdmin ? 'public' : 'private';
    await wiki.createSpace(trimmed, '', null, { visibility, isRoot: true });
    closeModal();
    name.value = '';
  }

  return {
    wiki,
    showModal,
    name,
    openModal,
    closeModal,
    submit,
  };
}
