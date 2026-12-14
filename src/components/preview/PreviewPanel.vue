<script setup lang="ts">
import {ref,watch,nextTick,onBeforeUnmount,onMounted} from 'vue';
import ToolButton from '@/components/ui/ToolButton.vue';
import PopupTransition from '@/components/ui/PopupTransition.vue';
const props=defineProps<{open:boolean;title:string;target:string;trigger:string;closeLabel:string}>();
const emit=defineEmits<{'update:open':[boolean]}>();
const MIN_W=280,MIN_H=110;
const panel=ref<HTMLElement>(),x=ref(8),y=ref(80),width=ref<number>(),height=ref<number>();
let placed=false,disposed=false;
function host(){return document.querySelector<HTMLElement>(props.target);}
function clamp(){
  const root=host(),element=panel.value;
  if(!root?.clientWidth||!element)return;
  const maxW=Math.max(MIN_W,root.clientWidth-16);
  const maxH=Math.max(MIN_H,root.clientHeight-16);
  if(width.value!==undefined)width.value=Math.min(maxW,Math.max(MIN_W,width.value));
  if(height.value!==undefined)height.value=Math.min(maxH,Math.max(MIN_H,height.value));
  const curW=width.value??element.offsetWidth;
  const curH=height.value??Math.min(element.offsetHeight,160);
  x.value=Math.max(8,Math.min(root.clientWidth-curW-8,x.value));
  y.value=Math.max(8,Math.min(root.clientHeight-curH-8,y.value));
  if(height.value!==undefined&&y.value+height.value>root.clientHeight-8){
    height.value=Math.max(MIN_H,root.clientHeight-y.value-8);
  }
}
function focusInput(){void nextTick(()=>{panel.value?.querySelector<HTMLElement>('input,textarea,select')?.focus({preventScroll:true});});}
watch(()=>props.open,async (open,previous)=>{
  await nextTick();
  if(disposed)return;
  if(open){
    const root=host(),element=panel.value;
    if(root&&element&&!placed){
      const toolbar=root.parentElement?.querySelector('.actbar')?.getBoundingClientRect(),bounds=root.getBoundingClientRect();
      x.value=Math.max(8,root.clientWidth-element.offsetWidth-12);
      y.value=toolbar?toolbar.bottom-bounds.top+8:80;
      placed=true;
    }
    clamp();
    focusInput();
  }else if(previous){
    const root=host();
    if(root?.clientWidth)root.parentElement?.querySelector<HTMLElement>(props.trigger)?.focus({preventScroll:true});
  }
},{immediate:true});
let drag:{id:number;x:number;y:number;left:number;top:number}|undefined;
function start(event:PointerEvent){
  if(event.button!==0||(event.target as Element).closest('button'))return;
  event.preventDefault();
  drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:x.value,top:y.value};
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function move(event:PointerEvent){if(!drag||event.pointerId!==drag.id)return;x.value=drag.left+event.clientX-drag.x;y.value=drag.top+event.clientY-drag.y;clamp();}
function end(){drag=undefined;}
type ResizeEdge='e'|'w'|'s'|'se'|'sw';
let resizing:{id:number;edge:ResizeEdge;x:number;y:number;left:number;top:number;w:number;h:number}|undefined;
function startResize(edge:ResizeEdge,event:PointerEvent){
  if(event.button!==0||!panel.value)return;
  event.preventDefault();
  event.stopPropagation();
  const rect=panel.value.getBoundingClientRect();
  resizing={id:event.pointerId,edge,x:event.clientX,y:event.clientY,left:x.value,top:y.value,w:rect.width,h:rect.height};
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function moveResize(event:PointerEvent){
  if(!resizing||event.pointerId!==resizing.id)return;
  const root=host();if(!root?.clientWidth)return;
  const dx=event.clientX-resizing.x,dy=event.clientY-resizing.y;
  if(resizing.edge==='e'||resizing.edge==='se'){
    const maxW=Math.max(MIN_W,root.clientWidth-resizing.left-8);
    width.value=Math.round(Math.min(maxW,Math.max(MIN_W,resizing.w+dx)));
  }else if(resizing.edge==='w'||resizing.edge==='sw'){
    const right=resizing.left+resizing.w;
    const maxW=Math.max(MIN_W,right-8);
    const nextW=Math.round(Math.min(maxW,Math.max(MIN_W,resizing.w-dx)));
    width.value=nextW;
    x.value=Math.round(right-nextW);
  }
  if(resizing.edge==='s'||resizing.edge==='se'||resizing.edge==='sw'){
    const maxH=Math.max(MIN_H,root.clientHeight-resizing.top-8);
    height.value=Math.round(Math.min(maxH,Math.max(MIN_H,resizing.h+dy)));
  }
}
function endResize(){resizing=undefined;}
function close(){emit('update:open',false);}
onMounted(()=>window.addEventListener('resize',clamp));onBeforeUnmount(()=>{disposed=true;window.removeEventListener('resize',clamp);});
defineExpose({focusInput});
</script>
<template>
  <Teleport :to="target" defer>
    <PopupTransition floating>
      <section v-if="open" ref="panel" class="preview-floating-panel" :class="{'is-resized':width!==undefined||height!==undefined,'is-resized-h':height!==undefined}" role="dialog" aria-modal="false" :aria-label="title" :style="{left:x+'px',top:y+'px',width:width!==undefined?width+'px':undefined,height:height!==undefined?height+'px':undefined,maxHeight:`calc(100% - ${y+8}px)`}" @keydown.esc.stop.prevent="close">
        <header class="preview-panel-head" @pointerdown="start" @pointermove="move" @pointerup="end" @pointercancel="end">
          <strong>{{title}}</strong>
          <ToolButton class="search-close" icon="cancel" :title="closeLabel+'（Esc）'" @click="close" />
        </header>
        <div class="preview-panel-content"><slot /></div>
        <div class="preview-panel-resize preview-panel-resize-e" @pointerdown="startResize('e',$event)" @pointermove="moveResize" @pointerup="endResize" @pointercancel="endResize" />
        <div class="preview-panel-resize preview-panel-resize-w" @pointerdown="startResize('w',$event)" @pointermove="moveResize" @pointerup="endResize" @pointercancel="endResize" />
        <div class="preview-panel-resize preview-panel-resize-s" @pointerdown="startResize('s',$event)" @pointermove="moveResize" @pointerup="endResize" @pointercancel="endResize" />
        <div class="preview-panel-resize preview-panel-resize-sw" @pointerdown="startResize('sw',$event)" @pointermove="moveResize" @pointerup="endResize" @pointercancel="endResize" />
        <div class="preview-panel-resize preview-panel-resize-se" @pointerdown="startResize('se',$event)" @pointermove="moveResize" @pointerup="endResize" @pointercancel="endResize" />
      </section>
    </PopupTransition>
  </Teleport>
</template>