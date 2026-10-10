import { computed } from 'vue';
import { useMediaQuery } from '@sse/ui';
import { BREAKPOINTS } from '@/constants/breakpoints';

export { useIsTouch } from '@sse/ui';
export function useBreakpoint() {
  const isPhone = useMediaQuery(`(max-width: ${BREAKPOINTS.phone}px)`);
  const isNarrow = useMediaQuery(`(max-width: ${BREAKPOINTS.narrow}px)`);
  return { isPhone, isNarrow, isDesktop: computed(() => !isNarrow.value) };
}
