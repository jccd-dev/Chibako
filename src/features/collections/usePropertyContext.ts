"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { PropertyDef } from "@/lib/property-types";
import { effectiveFields, type PropertyContext } from "./types";

export function usePropertyContext(id: string | undefined, folder: string, task: boolean) {
  const [version,refresh] = useState(0);
  const [loaded,setLoaded] = useState<{key:string;version:number;data:PropertyContext}>();
  const [saving,setSaving] = useState(false);
  const key = JSON.stringify([id,folder,task]);
  const context = loaded?.key === key ? loaded.data : undefined;
  // Until the new revision has loaded, another save would conflict with our own.
  const busy = saving || Boolean(context && loaded?.version !== version);
  useEffect(() => {
    const controller = new AbortController();
    // A task never takes a folder's collection fields, so a draft one needs only the vault definitions.
    const query = id ? "?note_id=" + encodeURIComponent(id) : folder && !task ? "?folder=" + encodeURIComponent(folder) : "";
    fetch("/api/properties" + query, {signal:controller.signal}).then(async response=>{
      if (!response.ok) throw new Error();
      const result = await response.json();
      const global: PropertyDef[] = result.properties;
      const data = query ? result : {properties:effectiveFields(global,[],[],[]), global, local:[],revision:0,task:false};
      if (!controller.signal.aborted) setLoaded({key,version,data});
    }).catch(()=>{
      if (controller.signal.aborted) return;
      toast.error("Could not load properties.");
      setLoaded(current=>current && {...current,version});
    });
    return ()=>controller.abort();
  },[key,id,folder,task,version]);

  async function saveLocalFields(fields: PropertyDef[], noteId=id) {
    if (!context || busy) return false;
    setSaving(true);
    try {
      const response = await fetch("/api/properties/local",{
        method:"PUT",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({note_id:noteId,revision:context.revision,fields}),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      refresh(v=>v+1);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save properties.");
      return false;
    } finally { setSaving(false); }
  }
  return {context,busy,saveLocalFields};
}
