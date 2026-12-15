import { createHash } from 'node:crypto';
export function seedId(key){const hex=createHash('sha256').update('resolve-template-v1:'+key).digest('hex');return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;}
export const business=seedId('business'), workspace='juniper-support';
export const people=[['admin','Avery Chen','admin'],['manager','Morgan Patel','manager'],['agent','Sam Rivera','agent'],['alex','Alex Kim','customer'],['jordan','Jordan Ellis','customer'],['bailey','Bailey Shaw','customer']].map(([key,name,role])=>({
 key,name,role,email:key+'@example.invalid',id:seedId('user:'+key),
 passwordEnv: `DEMO_${key.toUpperCase()}_PASSWORD`,
}));
export const tickets=[
 ['Connect our new design workspace','We are preparing a new client workspace. Could you help us review the setup checklist?','open','high',3],
 ['Invoice export needs a project reference','Our finance team needs the project reference included in the next export.','pending_customer','normal',4],
 ['Welcome packet is ready','Thanks for helping us finish onboarding. The welcome packet looks great.','resolved','low',5],
 ['Meeting room display loses its connection','The display disconnects after a few minutes. We attached a fictional diagnostic note.','new','high',3],
 ['Update the studio mailing preferences','Please help us update the studio contact preferences for next month.','open','normal',5],
 ['Confirm the launch checklist','Could someone review the checklist before our next launch rehearsal?','open','normal',4]
].map(([subject,body,status,priority,person],index)=>({id:seedId('ticket:'+index),message:seedId('message:'+index),subject,body,status,priority,person}));
