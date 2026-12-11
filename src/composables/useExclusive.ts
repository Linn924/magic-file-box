import {onMounted, onBeforeUnmount, shallowRef, defineAsyncComponent, type Component} from 'vue';
import {EXCLUSIVE_PROFILE} from '@shared/exclusive';
import {whenHomeStartupDone} from '@/services/startup';
export function useExclusive() {
  const effect = shallowRef<Component|null>(null);
  let disposed=false;
  onBeforeUnmount(()=>{disposed=true;});
  document.documentElement.dataset.exclusive='false';
  if (new URLSearchParams(location.search).has('preview')) return { effect };
  onMounted(async()=>{
    try {
      await whenHomeStartupDone();
      if (disposed) return;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (disposed) return;
      const state=await window.localPreview.getExclusiveState();
      if(!disposed && state.active && state.profile===EXCLUSIVE_PROFILE) {
        document.documentElement.dataset.exclusive='true';
        effect.value=defineAsyncComponent(()=>import('@/components/exclusive/WelcomeEffect.vue'));
      }
    } catch { /* Standard services remain available when activation cannot be read. */ }
  });
  return {effect};
}
