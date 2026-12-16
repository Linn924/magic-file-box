<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,toRaw} from 'vue';
import {openFileSource} from '@/services/fileSource';
import {paperSize,type PdfPrintOptions} from '@shared/printing';
import type {PreviewFile} from '@shared/files';

const props=defineProps<{file:PreviewFile;options:PdfPrintOptions}>();
const token=crypto.randomUUID(), controller=new AbortController();
const src=ref(''),failed=ref(false),size=ref<{width:number;height:number}>();
let blobUrl:string|undefined;
const dimensions=computed(()=>{
  if(!size.value)return {};
  const paper=paperSize(props.options);
  const {width,height}=size.value;
  const fit=Math.min((paper.width-20)/width,(paper.height-20)/height);
  const actual=25.4/96;
  const scale=props.options.scale==='fit'?fit:props.options.scale==='actual'?actual:Math.min(actual,fit);
  return {width:width*scale*0.55+'px',height:height*scale*0.55+'px'};
});
function loaded(e:Event){
  const img=e.target as HTMLImageElement;
  if(img.naturalWidth && img.naturalHeight)size.value={width:img.naturalWidth,height:img.naturalHeight};
  else failed.value=true;
}
onMounted(async()=>{
  try{
    const file=await window.localPreview.loadPreview(toRaw(props.file),token);
    if(controller.signal.aborted)return;
    if(file.error)throw Error(file.error);
    if(file.source?.kind==='image'){
      const session=await openFileSource(file,controller.signal);
      if(!controller.signal.aborted)src.value=session.info.url??'';
    }else if(file.bytes.length){
      const mime=({svg:'image/svg+xml',jpg:'image/jpeg'} as Record<string,string>)[file.ext]??'image/'+file.ext;
      src.value=blobUrl=URL.createObjectURL(new Blob([file.bytes.slice().buffer],{type:mime}));
    }else failed.value=true;
  }catch{if(!controller.signal.aborted)failed.value=true;}
});
onBeforeUnmount(()=>{
  controller.abort();
  void window.localPreview.cancelPreviewLoad(token).catch(()=>{});
  if(blobUrl)URL.revokeObjectURL(blobUrl);
});
</script>
<template>
  <small v-if="failed" role="status">图片示意不可用</small>
  <img v-else-if="src" class="print-image-thumbnail" :src="src" alt="图片打印示意"
    :style="dimensions" @load="loaded" @error="failed=true"/>
</template>
<style scoped>
.print-image-thumbnail{flex:none;max-width:none;max-height:none;object-fit:contain}
</style>
