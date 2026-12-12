"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { PropertyDef } from "@/lib/property-types";
import { effectiveFields, type PropertyContext } from "./types";
import { updateCollection } from "./collection-client";

export function usePropertyContext(id: string | undefined, folder: string, task: boolean) {
  const [version,refresh] = useState(0);
  const [loaded,setLoaded] = useState<{key:string;data:PropertyContext}>();
  const [busy,setBusy] = useState(false);
  const key = JSON.stringify([id,folder,task]);
  const context = loaded?.key === key ? loaded.data : undefined;
  useEffect(() => {
    const controller = new AbortController();
    const query = id ? "?note_id=" + encodeURIComponent(id) : folder ? "?folder=" + encodeURIComponent(folder) : "";
    fetch("/api/properties" + query, {signal:controller.signal}).then(async response=>{
      if (!response.ok) throw new Error();
      const result = await response.json();
      const global: PropertyDef[] = result.properties;
      const data = query ? result : {properties:effectiveFields(global,[],[],[]), global, local:[],revision:0,task:false};
      if (!controller.signal.aborted) setLoaded({key,data});
    }).catch(()=>{ if (!controller.signal.aborted) toast.error("Could not load properties."); });
    return ()=>controller.abort();
  },[key,id,folder,version]);

  async function saveDefinition(scope:"note"|"collection"|"vault", field:PropertyDef, remove=false, noteId=id) {
    if (!context || busy) return false;
    setBusy(true);
    try {
      if (scope==="collection") {
        if (!context.collection) throw new Error("This note is outside a collection.");
        const collection = context.collection;
        await updateCollection({...collection,fields:[...collection.fields.filter(f=>f.name!==field.name),field]});
      } else {
        const local = context.local.filter(f=>f.name!==field.name);
        if (!remove) local.push(field);
        const vault = scope==="vault";
        const response = await fetch(vault ? "/api/properties/register" : "/api/properties/local",{
          method:vault?"POST":"PUT",headers:{"Content-Type":"application/json"},
          body:JSON.stringify(vault?field:{note_id:noteId,revision:context.revision,fields:local}),
        });
        if (!response.ok) throw new Error((await response.json()).error);
      }
      refresh(v=>v+1);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save properties.");
      return false;
    } finally { setBusy(false); }
  }
  return {context,busy,saveDefinition};
}
