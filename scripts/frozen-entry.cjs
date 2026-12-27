'use strict';
// Dedicated offline executable. No HTTP server, monitoring, account or auto-start entry point.
const fs=require('node:fs'),path=require('node:path');
async function main(){
 const input=process.argv[2];
 if(!input||process.argv.length!==3)throw Error('请将一份独立的 archive-日期-时间-编号.sqlite 备份拖到检查程序上。');
 const outDir=fs.realpathSync(path.dirname(process.execPath));
 if(fs.realpathSync(path.dirname(path.resolve(input))).toLowerCase()===outDir.toLowerCase())throw Error('请把检查程序放在备份目录以外的独立目录。');
 if(/^(archive-backups|BilibiliLiveToolbox)$/i.test(path.basename(outDir))||fs.existsSync(path.join(outDir,'archive.sqlite')))throw Error('请使用单独的工具目录。');
 console.log('正在复制并核验独立快照，检查迁移、统计及空间用量。请保持此窗口开启。');
 const result=await require('./frozen-lab.cjs').run(input);
 const name='frozen-check-'+Date.now()+'.json';
 fs.writeFileSync(path.join(outDir,name),JSON.stringify(result,null,2),{flag:'wx',mode:0o600,flush:true});
 console.log('验收通过，汇总报告已写到工具所在目录。',name);
}
if(process.argv.includes('--reader') && process.send)require('../server/reader.cjs').worker();
else main().catch(e=>{
 console.error('未通过，未生成成功报告。',e.code||(/^[\u4e00-\u9fff]/.test(e.message)?e.message:'请检查输入的独立备份、临时空间和工具目录。'));
 process.exitCode=1;
});
