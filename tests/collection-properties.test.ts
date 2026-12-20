import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { getDb } from "../src/lib/db";
import { getPropertyDefs, registerPropertyDef } from "../src/lib/properties";

const vault = mkdtempSync(join(tmpdir(), "chibako-collection-properties-"));
process.env.CHIBAKO_DATA_DIR = vault;
after(() => { getDb().close(); rmSync(vault, { recursive: true, force: true }); });

test("adding an existing property cannot overwrite vault choices", () => {
  const before = getPropertyDefs();
  assert.throws(() => registerPropertyDef({name:"status",type:"string"}), /already exists/);
  assert.deepEqual(getPropertyDefs(), before);
});

import { getCollection, resolveProperties, saveCollection, saveLocalFields } from "../src/features/collections/collections";
import { createNote, deleteNote, duplicateNote, getNote, purgeNote, restoreNote, updateNote } from "../src/lib/notes";
import { NoteInputError } from "../src/lib/note-errors";
import { parseFrontmatter, serializeFrontmatter } from "../src/lib/markdown";
import { createFolder } from "../src/features/organization/folders";
import { deleteFolder, moveFolder } from "../src/features/organization/organization";
import { enableProject } from "../src/features/tasks/projects";

const config = {enabled:true, fields:[{name:"stage",type:"select",options:["One","Two"]}],views:[]};
test("direct members share fields without writing values or changing the vault",()=>{
  const note = createNote({title:"Example",folder:"Library",content:"body"});
  const child = createNote({title:"Child",folder:"Library/Child"});
  const task = createNote({title:"Task",folder:"Library",properties:{type:"task"}});
  const page = createNote({title:"Project",folder:"Library"});
  enableProject(page.id);
  const local = [{name:"stage",type:"select",options:["Personal"]}];
  saveLocalFields(note.id,0,local);
  saveCollection("Library",0,config);
  const stage = (note_id:string)=>resolveProperties({note_id}).properties.find(f=>f.name==="stage");
  assert.equal(stage(note.id)?.source,"collection");
  for (const other of [child,task,page]) assert.equal(stage(other.id),undefined);
  assert.equal(getNote(note.id)?.content,"body");
  assert.equal(getPropertyDefs().some(f=>f.name==="stage"),false);
  assert.throws(()=>saveCollection("Library",0,config),/changed elsewhere/);
  assert.throws(()=>saveLocalFields(note.id,1,[{name:"stage",type:"string"}]));
  assert.throws(()=>saveLocalFields(task.id,0,[{name:"status",type:"select",options:["Hidden"]}]));
  assert.throws(()=>saveCollection("Library",1,{...config,fields:[{name:"type",type:"string"}]}));
  assert.throws(()=>saveCollection("Library",1,{...config,fields:[{name:"stage",type:"checkbox"}]}));
  assert.equal(getCollection("Library").revision,1);
  updateNote(note.id,{folder:"Elsewhere"});
  assert.deepEqual(stage(note.id)?.options,["Personal"]);
  const copy = duplicateNote(note.id)!;
  assert.deepEqual(stage(copy.id)?.options,["Personal"]);
  assert.throws(()=>saveLocalFields(copy.id,0,[]),/changed elsewhere/);
  deleteNote(copy.id);
  assert.throws(()=>resolveProperties({note_id:copy.id}),/not found/);
  restoreNote(copy.id);
  assert.equal(stage(copy.id)?.source,"note");
  deleteNote(copy.id);
  purgeNote(copy.id);
  assert.equal(getDb().prepare("SELECT 1 FROM note_property_defs WHERE note_id=?").get(copy.id),undefined);
});

test("a note can rename and retype its own fields only when the stored value fits",()=>{
  const note = createNote({title:"Retype",properties:{effort:"soon",category:"Work"}});
  saveLocalFields(note.id,0,[{name:"effort",type:"string"}]);
  assert.throws(()=>saveLocalFields(note.id,1,[{name:"effort",type:"number"}]),/existing values/);
  assert.throws(()=>saveLocalFields(note.id,1,[{name:"category",type:"tags"}]),/existing values/);
  assert.equal(resolveProperties({note_id:note.id}).revision,1);
  updateNote(note.id,{properties:{effort:3}});
  saveLocalFields(note.id,1,[{name:"effort",type:"number"},{name:"category",type:"select",options:["Work"]}]);
  assert.deepEqual(resolveProperties({note_id:note.id}).local.map(f=>f.type),["number","select"]);
  assert.equal(getPropertyDefs().find(f=>f.name==="category")?.type,"string");
  saveLocalFields(note.id,2,["Due date","Año","日期","Cost ($)"].map(name=>({name,type:"string"})));
  for (const name of ["a:b",'a"b',"a\\b","a\nb","'a'","date"]) assert.throws(()=>saveLocalFields(note.id,3,[{name,type:"string"}]),NoteInputError);
  assert.throws(()=>saveCollection("Library",1,{...config,fields:[{name:"Due date",type:"string"}]}),/field names/);
});

test("note-local property names survive a frontmatter round trip",()=>{
  for (const name of ["Due date","Año","日期","Cost ($)","O'Brien","#1","- x"]) {
    assert.deepEqual(parseFrontmatter(serializeFrontmatter({[name]:"v"})+"Body"),{props:{[name]:"v"},body:"Body"});
  }
});

test("rename, disable and promotion preserve configuration without leaking into recreated paths",()=>{
  createFolder("Old/Books");
  saveCollection("Old/Books",0,config);
  moveFolder("Old","New");
  assert.deepEqual(getCollection("New/Books").fields,config.fields);
  saveCollection("New/Books",1,{...config,enabled:false});
  assert.equal(resolveProperties({folder:"New/Books"}).collection,undefined);
  assert.deepEqual(getCollection("New/Books").fields,config.fields);
  deleteFolder("New");
  assert.deepEqual(getCollection("Books").fields,config.fields);
  deleteFolder("Books");
  createFolder("Books");
  assert.equal(getCollection("Books").revision,0);
});

test("re-adding a field cannot reinterpret an existing value",()=>{
  const folder = "Type safety";
  const note = createNote({title:"Stored choice",folder,properties:{stage:"One"}});
  saveCollection(folder,0,config);
  saveCollection(folder,1,{...config,fields:[]});
  assert.throws(()=>saveCollection(folder,2,{...config,fields:[{name:"stage",type:"number"}]}),/existing values/);
  assert.equal(getCollection(folder).revision,2);
  assert.equal(getNote(note.id)?.properties.stage,"One");
});

test("a stale collection card cannot change a note after a folder move or settings edit",()=>{
  const folder = "Guarded";
  const note = createNote({title:"Moving",folder});
  const collection = saveCollection(folder,0,config);
  const change = {collection,expected_revision:note.content_revision,properties:{stage:"One"}};
  saveCollection(folder,1,config);
  assert.throws(()=>updateNote(note.id,change),/collection settings changed/);
  updateNote(note.id,{folder:"Destination"});
  assert.throws(()=>updateNote(note.id,{...change,collection:getCollection(folder)}),/collection settings changed/);
  assert.equal(getNote(note.id)?.content,"");
});
