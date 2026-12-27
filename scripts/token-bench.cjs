'use strict';
const {Queries}=require(require('node:path').resolve(process.argv[2]||'.','server/query.cjs'));
const q=new Queries({});
for(let n=0;n<3;n++){
 const start=performance.now();
 for(let i=0;i<60000;i++)q.tokens({text:'测试弹幕'+(n*60000+i)+' 哈哈'});
 console.log(JSON.stringify({batch:n+1,count:60000,cache:q.wordCache.size,ms:+(performance.now()-start).toFixed(2)}));
}
