import { withPanelDatabase } from './panel-database';
const {getDataFile}=require('../config/runtime-paths');
interface Preferences {lowMemory:boolean}
let cache:{value:Preferences,at:number}|null=null;
// 降低热路径开库频率：日志每来一条都会读本偏好。原 5s 缓存 + 每读都开库，在 node-sqlite3-wasm
// 多 Worker 并发下极易触发 `disk I/O error`。改为 30s 缓存、读失败绝不抛出、失败时回退上次值/默认值。
const CACHE_TTL_MS=30_000;

function safeRead():Preferences|null{
    try{
        return withPanelDatabase(getDataFile('panel-users.json'),db=>{
            const row=db.get("SELECT metadata FROM panel_meta WHERE section='runtime-preferences'");
            return {lowMemory:row?JSON.parse(String(row.metadata)).lowMemory===true:false};
        });
    }catch{ return null; }
}

export function readRuntimePreferences():Preferences {
    if(cache && Date.now()-cache.at<CACHE_TTL_MS)return {...cache.value};
    const value=safeRead();
    if(value){cache={value,at:Date.now()};return {...value};}
    // 数据库暂不可用：返回上次缓存或安全默认值，绝不让调用方（日志热路径/Worker）因 DB 异常崩溃。
    return cache ? {...cache.value} : {lowMemory:false};
}
export function saveRuntimePreferences(input:any):Preferences {
    if(!input || typeof input.lowMemory!=='boolean')throw new Error('运行模式无效');
    const value={lowMemory:input.lowMemory};
    withPanelDatabase(getDataFile('panel-users.json'),db=>db.run("INSERT INTO panel_meta(section,revision,metadata) VALUES('runtime-preferences',1,?) ON CONFLICT(section) DO UPDATE SET revision=revision+1,metadata=excluded.metadata",[JSON.stringify(value)]));
    cache={value,at:Date.now()};return {...value};
}
