import * as XLSX from 'xlsx';
// Session style metadata extends SheetJS row/column records.
declare module 'xlsx' {interface RowInfo {s?:any} interface ColInfo {s?:any}}

import {xlsRecords,type BiffRecord} from './biff';
export const borders=['','thin','medium','dashed','dotted','thick','double','hair','mediumDashed','dashDot','mediumDashDot','dashDotDot','mediumDashDotDot','slantDashDot'];
export const patterns=['none','solid','mediumGray','darkGray','lightGray','darkHorizontal','darkVertical','darkDown','darkUp','darkGrid','darkTrellis','lightHorizontal','lightVertical','lightDown','lightUp','lightGrid','lightTrellis','gray125','gray0625'];
export const paletteHex=('000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF '+
 '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333').split(' ');
const view=(data:Uint8Array)=>new DataView(data.buffer,data.byteOffset,data.byteLength);
const hex=(bytes:Uint8Array)=>Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();
function palette(list:BiffRecord[]){const colors=[...paletteHex],rec=list.find(rec=>rec.id===0x0092);if(rec){const count=view(rec.data).getUint16(0,true);for(let i=0;i<count&&i<56&&2+i*4+4<=rec.data.length;i++)colors[i+8]=hex(rec.data.subarray(2+i*4,5+i*4));}return colors;}
function font(data:Uint8Array,colors:string[]){
  if(data.length<16)throw Error('XLS 字体记录不完整。');const v=view(data),count=data[14],wide=data[15]&1;if(16+count*(wide?2:1)>data.length)throw Error('XLS 字体名称不完整。');
  let name='';for(let i=0;i<count;i++)name+=String.fromCharCode(wide?v.getUint16(16+i*2,true):data[16+i]);
  const flags=v.getUint16(2,true),index=v.getUint16(4,true),esc=v.getUint16(8,true),under=data[10];
  return {name,size:v.getUint16(0,true)/20,bold:v.getUint16(6,true)>=700,italic:!!(flags&2),strike:!!(flags&8),outline:!!(flags&16),shadow:!!(flags&32),condense:!!(flags&64),extend:!!(flags&128),family:data[11],charset:data[12],
    color:index===0x7fff?undefined:{argb:'FF'+(colors[index]||'000000')},vertAlign:esc===1?'superscript':esc===2?'subscript':undefined,
    underline:({1:true,2:'double',33:'singleAccounting',34:'doubleAccounting'} as Record<number,unknown>)[under]||false};
}
function decodeXf(data:Uint8Array,fonts:any[],colors:string[]):any{
  if(data.length!==20)throw Error('仅支持 BIFF8 的常见样式。');const v=view(data),a=v.getUint32(6,true),b=v.getUint32(10,true),c=v.getUint32(14,true),d=v.getUint16(18,true);
  const color=(index:number)=>({argb:'FF'+(colors[index]||(index===65?'FFFFFF':'000000'))});
  const side=(id:number,index:number)=>id?{style:borders[id],color:color(index)}:undefined;
  const own={font:fonts[v.getUint16(0,true)]||fonts[0],
    alignment:{horizontal:['general','left','center','right','fill','justify','centerContinuous','distributed'][a&7],vertical:['top','middle','bottom','justify','distributed'][(a>>4)&7]||'bottom',wrapText:!!(a&8),textRotation:((a>>8)&255)===255?'vertical':((a>>8)&255)>90?90-((a>>8)&255):((a>>8)&255),indent:(a>>16)&15,shrinkToFit:!!(a&(1<<20)),readingOrder:((a>>22)&3)===1?'ltr':((a>>22)&3)===2?'rtl':undefined},
    border:{left:side(b&15,(b>>16)&127),right:side((b>>4)&15,(b>>23)&127),top:side((b>>8)&15,c&127),bottom:side((b>>12)&15,(c>>7)&127),diagonal:side((c>>21)&15,(c>>14)&127)},
    fill:{type:'pattern',pattern:patterns[c>>>26]||'none',fgColor:color(d&127),bgColor:color((d>>7)&127)}};
  if(own.border.diagonal){(own.border.diagonal as any).up=!!(b&0x80000000);(own.border.diagonal as any).down=!!(b&0x40000000);}
  // fAtr bits control future updates from the parent, not whether stored fields are used now (MS-XLS CellXF).
  return own;
}
export function readXlsStyles(bytes:Uint8Array,book:XLSX.WorkBook){
  const {list}=xlsRecords(bytes);if(list[0]?.id!==0x0809||view(list[0].data).getUint16(0,true)!==0x600)return;
  const colors=palette(list),fonts:any[]=[],xfs=list.filter(rec=>rec.id===0x00e0).map(rec=>rec.data);for(const rec of list)if(rec.id===0x0031){if(fonts.length===4)fonts.push(undefined);fonts.push(font(rec.data,colors));}
  const styles=xfs.map(data=>({...decodeXf(data,fonts,colors),numFmt:(book as any).SSF?.[view(data).getUint16(2,true)]})),sheets=new Map<number,string>();
  let ordinal=0;for(const rec of list)if(rec.id===0x0085){if(rec.data[5]===0)sheets.set(view(rec.data).getUint32(0,true),book.SheetNames[ordinal]);ordinal++;}
  let offset=0;
  let name:string|undefined;offset=0;for(const rec of list){if(rec.id===0x0809)name=sheets.get(offset);offset+=4+rec.data.length;if(!name)continue;const sheet=book.Sheets[name];if(!sheet)continue;
    if(rec.id===0x208&&rec.data.length>=16){const v=view(rec.data),r=v.getUint16(0,true),flags=v.getUint32(12,true);if(flags&0x80){sheet['!rows']??=[];sheet['!rows'][r]={...sheet['!rows'][r],s:styles[(flags>>>16)&0xfff]};}}
    if(rec.id===0x7d&&rec.data.length>=8){const v=view(rec.data),id=v.getUint16(6,true);sheet['!cols']??=[];for(let c=v.getUint16(0,true);c<=v.getUint16(2,true)&&c<256;c++)sheet['!cols'][c]={...sheet['!cols'][c],s:styles[id]};}
    if([0x0006,0x0201,0x0203,0x0204,0x00fd,0x0205,0x027e,0x00be,0x00bd].includes(rec.id)&&rec.data.length>=6){const v=view(rec.data),r=v.getUint16(0,true),col=v.getUint16(2,true);
      const set=(c:number,id:number)=>{const address=XLSX.utils.encode_cell({r,c}),cell=sheet[address];if(styles[id]){sheet[address]=cell||{t:'z'};sheet[address].s=styles[id];}};
      if(rec.id===0x00bd||rec.id===0x00be){const stride=rec.id===0x00bd?6:2;for(let at=4,c=col;at+stride<=rec.data.length-2;at+=stride,c++)set(c,v.getUint16(at,true));}else set(col,v.getUint16(4,true));
    }
  }
}
