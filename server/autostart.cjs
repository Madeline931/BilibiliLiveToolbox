'use strict';

const {execFile}=require('node:child_process');
const {statSync}=require('node:fs');
const {win32:path}=require('node:path');
const RUN_KEY='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_VALUE='BilibiliLiveToolbox';
const EXE_NAME='bilibili-live-toolbox.exe';
const STATUS_TTL=60000;
const unsupported=()=>({supported:false,enabled:false,path:'',message:'未检测到桌面版 EXE，请使用 Bilibili Live Toolbox 桌面版开启开机自启。'});
function defaultExecutor(file,args,options){
    return new Promise(resolve=>execFile(file,args,{...options,encoding:'buffer'},(error,stdout,stderr)=>
        resolve({status:error?typeof error.code==='number'?error.code:null:0,stdout,stderr,error:error&&typeof error.code!=='number'?error:null})));
}
const isFile=file=>{try{return statSync(file).isFile()}catch{return false}};
const validExe=p=>typeof p==='string'&&path.isAbsolute(p)&&!/["\r\n\0]/.test(p)&&path.basename(p).toLowerCase()===EXE_NAME;
function startupCommand(exe){
    if(!validExe(exe))throw Error('无效的桌面程序路径');
    return '"'+path.normalize(exe)+'" --autostart';
}
function decodeCandidates(value){
    if(typeof value==='string')return [value];
    const bytes=Buffer.from(value||[]);
    const out=[];
    // reg.exe may redirect UTF-16 or the Windows console code page. Match the
    // current Unicode path against common Windows encodings before healing it.
    const labels=(bytes[0]===255&&bytes[1]===254||bytes.includes(0))?['utf-16le','utf-8']:['utf-8','gb18030','big5','shift_jis','euc-kr','windows-1252','ibm866'];
    for(const label of labels)try{out.push(new TextDecoder(label,{fatal:true}).decode(bytes));}catch{}
    return [...new Set(out)];
}
function registryValues(output){
    return [...new Set(decodeCandidates(output).map(text=>text.match(/^\s*BilibiliLiveToolbox[\t ]+REG_(?:SZ|EXPAND_SZ)[\t ]*(.*)$/im)?.[1]?.trim()).filter(x=>x!==undefined))];
}
function sameCommand(value,expected){
    const match=String(value||'').match(/^"([^"]+)"\s+--autostart\s*$/i);
    const desired=String(expected).match(/^"([^"]+)"\s+--autostart$/i);
    return !!match&&!!desired&&path.normalize(match[1]).toLowerCase()===path.normalize(desired[1]).toLowerCase();
}
class Autostart {
    constructor(options={}){
        this.platform=options.platform??process.platform;
        this.env=options.env??process.env;
        this.execPath=options.execPath??process.execPath;
        this.execute=options.executor??defaultExecutor;
        this.isFile=options.isFile??isFile;
        this.pending=Promise.resolve();
        this.now=options.now??Date.now;this.cache=null;
    }
    resolveExe(){
        if(this.platform!=='win32')return '';
        for(const candidate of [this.env.TOOLBOX_APP_EXE,path.join(path.dirname(this.execPath),EXE_NAME)]){
            if(validExe(candidate)&&this.isFile(candidate))return path.normalize(candidate);
        }
        return '';
    }
    serial(fn){
        const current=this.pending.then(fn,fn);
        this.pending=current.catch(()=>{});
        return current;
    }
    async run(args){
        const root=this.env.SystemRoot||this.env.WINDIR||'C:\\Windows';
        const result=await this.execute(path.join(root,'System32','reg.exe'),args,{windowsHide:true,timeout:3500,shell:false,maxBuffer:1024*1024});
        if(result?.error||result?.status==null)throw Error('无法访问 Windows 开机自启注册表');
        return result;
    }
    async read(){
        const result=await this.run(['query',RUN_KEY,'/v',RUN_VALUE]);
        if(result.status===0){
            const values=registryValues(result.stdout);
            if(!values.length)throw Error('无法解析 Windows 开机自启注册表值');
            return values;
        }
        // Exit 1 can also mean access denied. Confirm the containing key, or
        // that it is absent, instead of treating every query failure as off.
        if(result.status===1){
            const key=await this.run(['query',RUN_KEY]);
            if(key.status===0)return null;
            const parent=await this.run(['query',path.dirname(RUN_KEY)]);
            if(key.status===1&&parent.status===0)return null;
        }
        throw Error('读取 Windows 开机自启设置失败');
    }
    async write(exe){
        const command=startupCommand(exe);
        const result=await this.run(['add',RUN_KEY,'/v',RUN_VALUE,'/t','REG_SZ','/d',command,'/f']);
        if(result.status!==0)throw Error('写入 Windows 开机自启设置失败');
    }
    async remove(){
        const result=await this.run(['delete',RUN_KEY,'/v',RUN_VALUE,'/f']);
        if(result.status!==0)throw Error('关闭 Windows 开机自启失败');
    }
    cacheStatus(value){
        this.cache={value:{...value},at:this.now()};
        return {...value};
    }
    status({fresh=false}={}){return this.serial(async()=>{
        const exe=this.resolveExe();
        if(!exe)return this.cacheStatus(unsupported());
        const age=this.cache?this.now()-this.cache.at:Infinity;
        if(!fresh&&this.cache?.value.path===exe&&age>=0&&age<STATUS_TTL)return {...this.cache.value};
        this.cache=null;
        const values=await this.read();
        return this.cacheStatus({supported:true,enabled:values!==null,path:exe});
    });}
    setEnabled(enabled){return this.serial(async()=>{
        if(typeof enabled!=='boolean')throw Object.assign(Error('enabled 必须是布尔值'),{status:400});
        this.cache=null;
        const exe=this.resolveExe();
        if(!exe)return this.cacheStatus(unsupported());
        const current=await this.read();
        if(enabled){if(!current?.some(v=>sameCommand(v,startupCommand(exe))))await this.write(exe);}
        else if(current!==null)await this.remove();
        const after=await this.read();
        if(enabled?!after?.some(v=>sameCommand(v,startupCommand(exe))):after!==null)throw Error('开机自启注册表验证失败');
        return this.cacheStatus({supported:true,enabled,path:exe});
    });}
    reconcile(){return this.serial(async()=>{
        this.cache=null;
        const exe=this.resolveExe();if(!exe)return this.cacheStatus(unsupported());
        let values=await this.read();
        if(values!==null&&!values.some(v=>sameCommand(v,startupCommand(exe)))){
            await this.write(exe);
            values=await this.read();
            if(!values?.some(v=>sameCommand(v,startupCommand(exe))))throw Error('开机自启路径修复验证失败');
        }
        return this.cacheStatus({supported:true,enabled:values!==null,path:exe});
    });}
}
module.exports={Autostart,STATUS_TTL,RUN_KEY,RUN_VALUE,startupCommand,registryValues,sameCommand};
