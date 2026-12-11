<script setup lang="ts">
import {computed,onBeforeUnmount,ref,shallowRef,watch} from 'vue';
import type {PreviewFile} from '@shared/files';
import type {SourceRow} from '@shared/fileSource';
import {openFileSource,fileSourceError} from '@/services/fileSource';
import {usePreviewTask} from '@/composables/usePreviewTask';
import {LOG_RESULT_LIMIT,scanLogMatches,type LogMatchLine,type LogSearchResult} from '../core/logSearch';

const props=defineProps<{file:PreviewFile;query:string;encoding:string;lines?:string[];disabled?:boolean}>();
const emit=defineEmits<{select:[hit:LogMatchLine];'update:state':[state:{busy:boolean;status:string;count:number;matchedLines:number;selectedIndex:number;totalVisible:number}]}>();
const task=usePreviewTask(),busy=ref(false),status=ref(''),error=ref(''),page=ref(0),selected=ref(-1);
const result=shallowRef<LogSearchResult>();
const visible=computed(()=>result.value?.lines.slice(page.value*50,(page.value+1)*50)??[]);
let controller:AbortController|undefined,revision=0;
function cancel(){revision++;controller?.abort();controller=undefined;if(busy.value)status.value='已取消，结果未完成';busy.value=false;}
function reset(){cancel();result.value=undefined;status.value='';error.value='';page.value=0;selected.value=-1;}
watch(()=>[props.query,props.encoding,props.lines],reset,{flush:'sync'});
watch([busy,status,result,selected],()=>{
  const lines=result.value?.lines??[];
  const selectedIndex=lines.findIndex(item=>item.line===selected.value);
  emit('update:state',{
    busy:busy.value,
    status:status.value,
    count:result.value?.count??0,
    matchedLines:result.value?.matchedLines??0,
    selectedIndex,
    totalVisible:lines.length,
  });
},{immediate:true,flush:'sync'});
task.signal.addEventListener('abort',reset,{once:true});
onBeforeUnmount(()=>{reset();task.signal.removeEventListener('abort',reset);});
async function run(){
  reset();if(!props.query.trim()||props.disabled||task.signal.aborted)return;
  const current=revision,abort=new AbortController();controller=abort;busy.value=true;status.value='正在查找…';
  const query=props.query,encoding=props.encoding,lines=props.lines,release=task.hold?.();
  let source:Awaited<ReturnType<typeof openFileSource>>|undefined;
  try{
    if(!lines)source=await openFileSource(props.file,abort.signal,encoding||undefined);
    async function* pages():AsyncGenerator<SourceRow[]>{
      if(lines){
        for(let start=0;start<lines.length;start+=100){abort.signal.throwIfAborted();yield lines.slice(start,start+100).map((text,i)=>({index:start+i,line:start+i+1,cells:[text]}));}
      }else{
        let start=0;
        while(true){
          abort.signal.throwIfAborted();const next=await source!.page({start});
          yield next.rows;if(!next.more)break;
          const after=(next.rows.at(-1)?.index??start-1)+1;
          if(after<=start)throw Error('读取位置无效。');start=after;
        }
      }
    }
    const found=await scanLogMatches(pages(),query,abort.signal,value=>{if(current===revision)result.value=value;});
    if(current!==revision)return;result.value=found;status.value='查找完成';
  }catch(cause){if(current!==revision||abort.signal.aborted)return;status.value='查找未完成';error.value=fileSourceError(cause);}
  finally{await source?.close();release?.();if(current===revision){busy.value=false;controller=undefined;}}
}
function select(hit:LogMatchLine){selected.value=hit.line;emit('select',hit);}
function step(direction:1|-1){
  const lines=result.value?.lines??[];
  if(!lines.length||props.disabled)return;
  const current=lines.findIndex(item=>item.line===selected.value);
  const nextIndex=current<0?(direction>0?0:lines.length-1):(current+direction+lines.length)%lines.length;
  page.value=Math.floor(nextIndex/50);
  select(lines[nextIndex]);
}
defineExpose({run,cancel,reset,step});
</script>
<template>
  <section class="log-find-all" aria-label="日志查找全部">
    <div class="log-find-actions"><button type="button" class="log-find-all-run" :disabled="disabled||busy||!query.trim()||query.length>256" @click="run">查找全部（Find All）</button><button v-if="busy" type="button" class="log-find-all-cancel" @click="cancel">取消查找</button><button v-if="result&&!busy" type="button" class="log-find-all-clear" @click="reset">清除结果</button></div>
    <template v-if="status">
      <p class="log-find-all-status" role="status">{{status}}<template v-if="result"> · {{result.count}} 处匹配，{{result.matchedLines}} 个匹配行<template v-if="busy"> · 已扫描 {{result.scanned}} 行</template></template></p>
      <p v-if="error" role="alert">{{error}}</p>
      <p v-if="result&&result.matchedLines>LOG_RESULT_LIMIT">匹配总数包含全文；列表仅保留前 {{LOG_RESULT_LIMIT}} 个匹配行，请缩小查询范围以查看其余结果。</p>
      <ol v-if="visible.length" class="log-find-all-list" :start="page*50+1" aria-label="匹配行列表">
        <li v-for="hit in visible" :key="hit.line"><button type="button" :disabled="disabled" :aria-current="selected===hit.line?'true':undefined" :data-log-line="hit.line" @click="select(hit)"><span class="log-hit-location">第 {{hit.line}} 行 · {{hit.count}} 处</span><span class="log-hit-preview">{{hit.preview}}</span></button></li>
      </ol>
      <div v-if="result&&result.lines.length>50" class="log-find-actions"><button type="button" class="log-results-prev" :disabled="page===0" @click="page--">上一页结果</button><span>{{page+1}} / {{Math.ceil(result.lines.length/50)}}</span><button type="button" class="log-results-next" :disabled="(page+1)*50>=result.lines.length" @click="page++">下一页结果</button></div>
    </template>
  </section>
</template>
<style scoped>
.log-find-all{width:100%;min-width:0;font-size:12px;margin-top:8px;padding-top:8px;border-top:1px solid var(--line)}.log-find-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}.log-find-all p{margin:6px 0}.log-find-all button{padding:5px 8px}.log-find-all-list{max-height:min(220px,25vh);overflow:auto;list-style:none;padding:0;margin:6px 0;border:1px solid var(--line);border-radius:4px}.log-find-all-list li+li{border-top:1px solid var(--line)}.log-find-all-list button{display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;text-align:left;gap:3px;width:100%;height:auto;white-space:normal;line-height:1.5;border:0;border-radius:0;background:var(--panel);color:var(--text)}.log-find-all-list button>span{flex-shrink:0}.log-find-all-list button:hover{background:var(--hover-bg)}.log-find-all-list button[aria-current=true]{background:var(--active-bg);box-shadow:inset 3px 0 0 var(--accent)}.log-hit-location{color:var(--muted)}.log-hit-preview{white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%}
:global(.preview-floating-panel.is-resized) .log-find-all{display:flex;flex-direction:column;flex:1;min-height:0}
:global(.preview-floating-panel.is-resized) .log-find-all-list{flex:1;max-height:none;min-height:100px}
</style>
