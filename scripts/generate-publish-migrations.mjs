// Raw SQL is authoritative. Generate one immutable Publish adapter per raw file.
import { readFile,readdir,mkdir,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root=new URL('../',import.meta.url), directory=new URL('drizzle/',root);
const files=(await readdir(new URL('migrations/',root))).filter(x=>x.endsWith('.sql')).sort();
const journal={version:'7',dialect:'postgresql',entries:[]};
await mkdir(new URL('meta/',directory),{recursive:true});
for(const [index,name]of files.entries()){
 const sql=await readFile(new URL('migrations/'+name,root),'utf8'),hash=createHash('sha256').update(sql).digest('hex');
 if(!/^[a-z0-9_]+\.sql$/.test(name)||sql.includes('$resolve_sql$'))throw new Error('Unsupported migration delimiter/name');
 const output=`-- Generated from migrations/${name}; never edit this adapter or applied raw SQL.
SELECT pg_advisory_xact_lock(74283200);
CREATE TABLE IF NOT EXISTS resolve_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now());
DO $resolve_bridge$ BEGIN
 IF EXISTS(SELECT FROM resolve_migrations WHERE name='${name}') THEN
  IF NOT EXISTS(SELECT FROM resolve_migrations WHERE name='${name}' AND checksum='${hash}') THEN RAISE EXCEPTION 'Applied migration changed: ${name}'; END IF;
 ELSE
  EXECUTE $resolve_sql$${sql}$resolve_sql$;
  INSERT INTO resolve_migrations(name,checksum) VALUES('${name}','${hash}');
 END IF;
END $resolve_bridge$;
`;
 const target=new URL(name,directory);let existing;try{existing=await readFile(target,'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
 if(existing!==undefined&&existing!==output)throw new Error('Immutable migration changed: '+name+'. Add a new raw migration instead.');
 if(process.argv.includes('--check')){if(existing!==output)throw new Error('Run pnpm db:publish:generate and commit the new adapters.');}
 else if(existing===undefined)await writeFile(target,output);
 journal.entries.push({idx:index,version:'7',when:1700000000000+index,tag:name.slice(0,-4),breakpoints:true});
}
const journalPath=new URL('meta/_journal.json',directory),content=JSON.stringify(journal,null,2)+'\n';
if(process.argv.includes('--check')){if(await readFile(journalPath,'utf8')!==content)throw new Error('Publish journal drift; run pnpm db:publish:generate.');}
else {
 let previous;try{previous=JSON.parse(await readFile(journalPath,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
 if(previous?.entries.some((entry,index)=>JSON.stringify(entry)!==JSON.stringify(journal.entries[index])))throw new Error('Existing Publish journal changed. Only append raw migrations.');
 await writeFile(journalPath,content);
}
