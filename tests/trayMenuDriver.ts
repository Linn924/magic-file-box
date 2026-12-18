import {Tray,type Menu} from 'electron';
let menu:Menu|undefined;
let instance:Tray|undefined;
const original=Tray.prototype.setContextMenu;
/** Observe the actual native menu while preserving Electron's implementation. */
Tray.prototype.setContextMenu=function(value:Menu|null){instance=this;menu=value??undefined;return original.call(this,value);};
export const trayMenu=()=>menu;
export const clickTrayIcon=()=>{instance?.emit('click');};
