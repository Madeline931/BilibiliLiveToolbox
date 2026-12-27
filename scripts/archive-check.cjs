'use strict';
// This standalone entry point does not launch the collector, server or UI.
const fs=require('node:fs');
const path=require('node:path');
const {run}=require('../server/archive-tools.cjs');
const args=process.argv.slice(2);
async function main(){
    const action=args[0]||'all';
    if(!['all','backup','check','rehearse'].includes(action))throw Error('请选择 all、backup、check 或 rehearse');
    if (!args[1] && !process.env.LOCALAPPDATA) throw Error('请指定源数据库文件');
    const home=path.join(process.env.LOCALAPPDATA||'.','BilibiliLiveToolbox');
    const source=path.resolve(args[1]||path.join(require('../server/storage.cjs').storage(home).status().dir,'archive.sqlite'));
    const existing=action==='check'||action==='rehearse';
    const dir=existing?path.dirname(source):path.resolve(args[2]||path.join(path.dirname(source),'archive-backups'));
    console.log('来源',source,'\n备份目录',dir);
    let previous='';
    const result=await run({action,source,dir,file:path.basename(source)},(stage,pct)=>{
        const text=stage+(typeof pct==='number'?' '+(Math.floor(pct/5)*5)+'%':'');
        if(previous!==text){console.log(text);previous=text}
    });
    const report=path.join(dir,result.file+'.'+action+'-'+Date.now()+'.json');
    fs.writeFileSync(report,JSON.stringify(result,null,2)+'\n',{encoding:'utf8',flag:'wx',mode:0o600});
    console.log('完成',path.join(dir,result.file),'\n汇总报告',report);
    if(result.stats)console.log(JSON.stringify(result.stats));
}
main().catch(e=>{console.error('任务未完成',e.message);process.exitCode=1});

