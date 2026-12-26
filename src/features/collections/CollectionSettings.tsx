"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { PROPERTY_TYPES, type PropertyType } from "@/lib/property-types";
import type { Collection } from "./types";

import { updateCollection } from "./collection-client";

function draftFields(collection: Collection) {
  return collection.fields.map(field => ({...field, saved:true, options:field.options?.join(", ") ?? ""}));
}

export function CollectionSettings({collection,onSaved}: {collection:Collection; onSaved:(saved:Collection)=>void}) {
  const [open,setOpen] = useState(false);
  const [fields,setFields] = useState(() => draftFields(collection));
  const [saving,setSaving] = useState(false);
  const [base,setBase] = useState(collection);

  async function save(enabled:boolean) {
    setSaving(true);
    try {
      const next = enabled ? fields.map(({name,type,options}) => ({
        name, type, ...(type === "select" && {options:options.split(",").map(s=>s.trim()).filter(Boolean)}),
      })) : base.fields;
      onSaved(await updateCollection({...base,fields:next,enabled}));
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update collection.");
    } finally { setSaving(false); }
  }

  return <Dialog open={open} onOpenChange={value=>{
    if (saving) return;
    if (value) { setBase(collection); setFields(draftFields(collection)); }
    setOpen(value);
  }}>
    <DialogTrigger render={<Button variant={collection.enabled ? "outline" : "default"} size="sm" />}>
      {collection.enabled ? "Collection settings" : "Enable collection"}
    </DialogTrigger>
    <DialogContent size="lg">
      <DialogHeader>
        <DialogTitle>Collection settings</DialogTitle>
        <DialogDescription>Share fields across ordinary notes directly in {base.folder}. Removing a field keeps its values in the notes.</DialogDescription>
      </DialogHeader>
      <DialogBody>
        {fields.map((field,i) => {
          const edit = (patch:Partial<typeof field>) => setFields(fields.map((f,j)=>i===j?{...f,...patch}:f));
          return <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
            <Input aria-label={`Field ${i+1} name`} placeholder="Field name" value={field.name} onChange={e=>edit({name:e.target.value})} readOnly={field.saved} />
            <NativeSelect aria-label={`Field ${i+1} type`} disabled={field.saved} value={field.type} onChange={e=>edit({type:e.target.value as PropertyType})}>
              {PROPERTY_TYPES.map(type=><NativeSelectOption key={type} value={type}>{type}</NativeSelectOption>)}
            </NativeSelect>
            <Button size="sm" variant="ghost" aria-label={`Remove field ${i+1}`} onClick={()=>setFields(fields.filter((_,j)=>i!==j))}>Remove</Button>
            {field.type==="select" && <Input className="col-span-3" aria-label={`Field ${i+1} choices`} placeholder="Choices, separated by commas" value={field.options} onChange={e=>edit({options:e.target.value})}/>}
          </div>;
        })}
        <Button variant="outline" size="sm" className="self-start" onClick={()=>setFields([...fields,{name:"",type:"string",options:"",saved:false}])}>Add field</Button>
      </DialogBody>
      <DialogFooter>
        {base.enabled && <Button variant="ghost" className="sm:mr-auto" disabled={saving} onClick={()=>void save(false)}>Disable collection</Button>}
        <Button loading={saving} disabled={saving} onClick={()=>void save(true)}>Save collection</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
