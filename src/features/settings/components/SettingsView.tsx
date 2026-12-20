"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useAppearance } from "@/components/providers/AppearanceProvider";
import { PropertyIcon } from "@/components/PropertyIcon";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { IconCheck, IconKey, IconPlus, IconTrash, IconX } from "@/components/icons";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UpdatesPanel } from "@/features/updates/components/UpdatesPanel";
import { InstallAppPanel } from "@/features/pwa/components/InstallAppPanel";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/LoadingStatus";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FONT_OPTIONS, type FontChoice } from "@/lib/appearance";
import type { PropertyDef, PropertyType } from "@/lib/property-types";
import { PROPERTY_TYPES } from "@/lib/property-types";
import { getNewPasswordError, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } from "@/lib/password-policy";

const FONT_ITEMS = Object.fromEntries(FONT_OPTIONS.map((option) => [option.value, option.label]));

/** A property row plus the raw comma-separated text, so typing a separator isn't eaten. */
type PropDefDraft = PropertyDef & { optionsText?: string };

const parseOptions = (raw: string): string[] => raw.split(",").map((s) => s.trim()).filter(Boolean);

const ALL_SCOPES = [
  "notes:read",
  "notes:write",
  "memory:write",
  "notes:purge",
  "search:read",
  "schema:read",
  "schema:write",
  "keys:read",
  "keys:write",
  "finance:read",
  "finance:write",
  "finance:manage",
];

interface ApiKey {
  id: string;
  name: string;
  scopes: string[];
  created_at: number;
  last_used_at: number | null;
}

interface EmbeddingStatus {
  enabled: boolean;
  provider: string;
  model: string;
  dim: number;
  input_version: number;
  indexed: number;
  stale: number;
  total: number;
  rows: number;
  last_error: string | null;
  last_indexed_at: number | null;
}

export function SettingsView() {
  const router = useRouter();
  const { appearance, setFont } = useAppearance();
  const [tab, setTab] = useState<"appearance" | "schema" | "properties" | "keys" | "recall" | "password" | "updates" | "install">("schema");
  const [schema, setSchema] = useState("");
  const [schemaSaved, setSchemaSaved] = useState(false);
  const [propDefs, setPropDefs] = useState<PropDefDraft[]>([]);
  const [propsSaved, setPropsSaved] = useState(false);
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyScopes, setNewKeyScopes] = useState<string[]>(["notes:read", "search:read", "schema:read"]);
  const [revealed, setRevealed] = useState<{ name: string; key: string } | null>(null);
  const [pw, setPw] = useState({ current: "", next: "" });
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState(false);
  const [embStatus, setEmbStatus] = useState<EmbeddingStatus | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [embLoading, setEmbLoading] = useState(false);
  const [embError, setEmbError] = useState("");
  const [pending, setPending] = useState<string | null>(null);

  async function runAction(name: string, operation: () => Promise<void>) {
    if (pending) return;
    setPending(name);
    try {
      await operation();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not complete the request. Try again.");
    } finally {
      setPending(null);
    }
  }

  useEffect(() => {
    if (tab === "recall" && !embStatus) void loadEmbeddings();
  }, [tab, embStatus]);

  useEffect(() => {
    let current = true;
    Promise.all(["schema", "properties", "keys"].map(async (name) => {
      const response = await fetch(`/api/${name}`);
      if (!response.ok) throw new Error("Could not load settings. Reload to try again.");
      return response.json();
    })).then(([schema, properties, keys]) => {
      if (!current) return;
      setSchema(schema.schema);
      setPropDefs(properties.properties ?? []);
      setKeys(keys.keys);
    }).catch(() => {
      if (current) setLoadError("Could not load settings. Reload to try again.");
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, []);

  function updatePropDef(index: number, patch: Partial<PropDefDraft>) {
    setPropDefs((defs) => defs.map((d, i) => {
      const next = i === index ? { ...d, ...patch } : d;
      if (next.type !== "select") {
        delete next.options;
        delete next.optionsText;
      }
      return next;
    }));
  }

  function addPropDef() {
    setPropDefs((defs) => {
      let name = "property";
      for (let i = 2; defs.some((d) => d.name === name); i++) name = `property${i}`;
      return [...defs, { name, type: "string" as PropertyType }];
    });
  }

  async function savePropDefs() {
    // Strip the local draft text; the parsed `options` array is the persisted shape.
    const payload: PropertyDef[] = propDefs.map((def) => {
      const clean: PropertyDef = { name: def.name, type: def.type };
      if (def.type === "select") clean.options = def.options ?? [];
      return clean;
    });
    const res = await fetch("/api/properties", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ properties: payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setPropDefs(data.properties ?? propDefs);
      setPropsSaved(true);
      setTimeout(() => setPropsSaved(false), 2000);
    } else {
      toast.error(data.error || "Could not save properties.");
    }
  }

  async function loadKeys() {
    const res = await fetch("/api/keys");
    if (!res.ok) throw new Error("Could not load API keys. Try again.");
    setKeys((await res.json()).keys);
  }

  async function loadEmbeddings() {
    setEmbLoading(true);
    setEmbError("");
    try {
      const res = await fetch("/api/embeddings");
      if (!res.ok) throw new Error();
      setEmbStatus((await res.json()).status as EmbeddingStatus);
    } catch {
      setEmbError("Could not load Recall status. Try Refresh status.");
    } finally {
      setEmbLoading(false);
    }
  }

  async function runReindex() {
    setReindexing(true);
    try {
      let remaining = Infinity;
      let guard = 0;
      while (remaining > 0 && guard++ < 50) {
        const res = await fetch("/api/embeddings/reindex", { method: "POST" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(data.error || "Reindex failed.");
          return;
        }
        remaining = data.remaining ?? 0;
        if (data.status) setEmbStatus(data.status as EmbeddingStatus);
      }
      await loadEmbeddings();
      toast.success("Reindex complete.");
    } catch {
      toast.error("Could not reindex notes. Try again.");
    } finally {
      setReindexing(false);
    }
  }

  async function saveSchema() {
    const res = await fetch("/api/schema", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schema }),
    });
    if (res.ok) {
      setSchemaSaved(true);
      setTimeout(() => setSchemaSaved(false), 2000);
    } else {
      throw new Error("Could not save schema. Try again.");
    }
  }

  async function restoreDefaultSchema() {
    setRestoreConfirm(false);
    const res = await fetch("/api/schema/default");
    if (res.ok) {
      const data = await res.json();
      setSchema(data.schema);
      toast("Default restored — press Save schema to apply.");
    } else {
      throw new Error("Could not restore the default schema. Try again.");
    }
  }
  async function createKey() {
    if (!newKeyName.trim()) {
      toast.error("Name your key first", { description: "e.g. Hermes, Claude, Cursor." });
      return;
    }
    const res = await fetch("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newKeyName.trim(), scopes: newKeyScopes }),
    });
    if (res.ok) {
      const { name, key } = await res.json();
      setRevealed({ name, key });
      setNewKeyName("");
      await loadKeys();
    } else {
      throw new Error("Could not create API key. Try again.");
    }
  }

  async function revoke() {
    if (!revokeTarget) return;
    const res = await fetch(`/api/keys/${revokeTarget}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Could not revoke API key. Try again.");
    setRevokeTarget(null);
    await loadKeys();
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwMsg(null);
    const error = getNewPasswordError(pw.next);
    if (error) return setPwMsg({ ok: false, text: error });
    const res = await fetch("/api/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pw),
    });
    const data = await res.json();
    setPwMsg({ ok: res.ok, text: data.error ?? "Password updated." });
    if (res.ok) setPw({ current: "", next: "" });
  }

  return (
    <div className="mx-auto max-w-3xl overflow-y-auto px-6 py-6">
      <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
      {loadError && <p role="alert" className="mt-3 text-sm text-destructive">{loadError}</p>}
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="mt-4">
        <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <TabsList className="w-max min-w-full">
            <TabsTrigger value="appearance">Appearance</TabsTrigger>
            <TabsTrigger value="schema">Knowledge schema (AGENTS.md)</TabsTrigger>
            <TabsTrigger value="properties">Properties</TabsTrigger>
            <TabsTrigger value="keys">API keys</TabsTrigger>
            <TabsTrigger value="recall">Recall</TabsTrigger>
            <TabsTrigger value="password">Password</TabsTrigger>
            <TabsTrigger value="updates">Updates</TabsTrigger>
            <TabsTrigger value="install">Install app</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="appearance" className="fade-in">
          <Card className="mt-3">
            <CardHeader>
              <CardTitle>Fonts</CardTitle>
              <CardDescription>Choose separate typefaces for the interface and your notes. Changes apply immediately in this browser.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="interface-font">Interface font</FieldLabel>
                  <Select
                    items={FONT_ITEMS}
                    value={appearance.interfaceFont}
                    onValueChange={(value) => { if (value !== null) setFont("interfaceFont", value as FontChoice); }}
                  >
                    <SelectTrigger id="interface-font" className="w-full sm:w-72" data-font-preview={appearance.interfaceFont}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {FONT_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value} data-font-preview={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="note-font">Note font</FieldLabel>
                  <Select
                    items={FONT_ITEMS}
                    value={appearance.noteFont}
                    onValueChange={(value) => { if (value !== null) setFont("noteFont", value as FontChoice); }}
                  >
                    <SelectTrigger id="note-font" className="w-full sm:w-72" data-font-preview={appearance.noteFont}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {FONT_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value} data-font-preview={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </FieldGroup>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="schema" className="fade-in">
          <div className="flex flex-col gap-3 pt-3">
            <p className="text-sm text-muted-foreground">
              This is the <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">AGENTS.md</code>-format instructions served to your AI agent. It defines how your agent should read, link, and compile notes — the &ldquo;second brain&rdquo; contract. Edits apply immediately to any agent that fetches it via REST or MCP.
            </p>
            {loading ? <LoadingSkeleton className="h-[26rem]" shape={<Skeleton className="h-full w-full" />}>Loading settings…</LoadingSkeleton> : <Textarea aria-label="Knowledge schema" className="h-[26rem] font-mono text-[13px] leading-relaxed" value={schema} disabled={!!loadError || pending === "schema"} onChange={(e) => setSchema(e.target.value)} spellCheck={false} />}
            <div className="flex items-center gap-2">
              <Button onClick={() => void runAction("schema", saveSchema)} loading={pending === "schema"} disabled={loading || !!loadError || !!pending || schemaSaved}>
                {schemaSaved ? <><IconCheck size={14} data-icon="inline-start" /> Saved</> : "Save schema"}
              </Button>
              <Button variant="outline" onClick={() => setRestoreConfirm(true)} loading={pending === "restore"} disabled={!!pending || loading}>
                Restore default
              </Button>
              <span className="ml-auto text-xs text-muted-foreground">
                {schema.length.toLocaleString()} chars
              </span>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="properties" className="fade-in">
          <div className="flex flex-col gap-3 pt-3">
            <p className="text-sm text-muted-foreground">
              Define the properties every note can carry (stored as YAML frontmatter). Typed, consistent
              properties are what keep a vault searchable — the note editor renders them as inputs, and AI agents read this
              dictionary to set and filter by them.
            </p>
            {propDefs.length === 0 ? (
              <p className="text-sm text-muted-foreground">No properties defined yet.</p>
            ) : (
              <ul className="divide-y divide-border border-y border-border">
                {propDefs.map((def, i) => (
                  <li key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(6rem,8rem)_auto] items-end gap-2 py-3">
                    <Field className="min-w-0">
                      <FieldLabel htmlFor={`definition-name-${i}`} className="text-muted-foreground"><PropertyIcon type={def.type} /> Name</FieldLabel>
                      <Input id={`definition-name-${i}`} value={def.name} onChange={(e) => updatePropDef(i, { name: e.target.value })} aria-label="Property name" maxLength={64} />
                    </Field>
                    <Field className="min-w-0">
                      <FieldLabel htmlFor={`definition-type-${i}`} className="text-muted-foreground">Type</FieldLabel>
                      <Select
                        items={Object.fromEntries(PROPERTY_TYPES.map((t) => [t, t]))}
                        value={def.type}
                        onValueChange={(v) => { if (v !== null) updatePropDef(i, { type: v as PropertyType }); }}
                      >
                        <SelectTrigger id={`definition-type-${i}`} className="w-full" aria-label={`Type of ${def.name}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {PROPERTY_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </Field>
                    {def.type === "select" && (
                      <Field className="col-span-full min-w-0">
                        <FieldLabel htmlFor={`definition-options-${i}`} className="text-muted-foreground">Allowed values</FieldLabel>
                        <Input
                          id={`definition-options-${i}`}
                          value={def.optionsText ?? (def.options ?? []).join(", ")}
                          placeholder="comma, separated, values"
                          onChange={(e) => updatePropDef(i, { optionsText: e.target.value, options: parseOptions(e.target.value) })}
                          aria-label={`Options for ${def.name}`}
                        />
                      </Field>
                    )}
                    <Button variant="ghost" size="icon" aria-label={`Remove ${def.name}`} className="col-start-3 row-start-1 text-muted-foreground hover:text-destructive" onClick={() => setPropDefs((defs) => defs.filter((_, j) => j !== i))}>
                      <IconTrash size={14} />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={addPropDef}>
                <IconPlus size={14} data-icon="inline-start" /> Add property
              </Button>
              <Button onClick={() => void runAction("properties", savePropDefs)} loading={pending === "properties"} disabled={loading || !!loadError || !!pending || propsSaved}>
                {propsSaved ? <><IconCheck size={14} data-icon="inline-start" /> Saved</> : "Save properties"}
              </Button>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="keys" className="fade-in">
          <div className="flex flex-col gap-5 pt-3">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><IconKey size={15} /> New agent key</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <Input placeholder="Label, e.g. Hermes" value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} aria-label="Key label" />
                <Field>
                  <FieldLabel>Scopes</FieldLabel>
                  <ToggleGroup multiple variant="outline" size="sm" className="flex-wrap" value={newKeyScopes}
                    onValueChange={(values) => setNewKeyScopes(values as string[])} aria-label="Key scopes">
                    {ALL_SCOPES.map((s) => (
                      <ToggleGroupItem key={s} value={s}>{s}</ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <p className="text-xs leading-relaxed text-muted-foreground">Finance scopes are independent. Reading balances requires finance:read; managing accounts requires finance:manage. Existing keys keep their current permissions.</p>
                </Field>
                <div><Button onClick={() => void runAction("key", createKey)} loading={pending === "key"} disabled={loading || !!loadError || !!pending}>Generate key</Button></div>
              </CardContent>
            </Card>

            {revealed && (
              <Card className="ring-primary/50">
                <CardContent className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="text-primary">Key created — copy it now</CardTitle>
                    <CardDescription className="mt-0.5">
                      {revealed.name} · <span className="font-semibold text-destructive">It won&apos;t be shown again.</span>
                    </CardDescription>
                    <code className="mt-2 block select-all break-all rounded-lg bg-muted px-3 py-2 font-mono text-xs">{revealed.key}</code>
                  </div>
                  <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setRevealed(null)}><IconX size={14} /></Button>
                </CardContent>
              </Card>
            )}

            <div>
              <h3 className="text-sm font-semibold">Existing keys ({keys.length})</h3>
              {keys.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">No keys yet.</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {keys.map((k) => (
                    <li key={k.id} className="flex items-center gap-3 rounded-lg bg-card py-2 pl-4 pr-2 ring-1 ring-foreground/10">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{k.name || "Unnamed"}</p>
                        <p className="text-xs text-muted-foreground">
                          {k.scopes.join(", ")} · created {new Date(k.created_at * 1000).toLocaleDateString()}
                          {k.last_used_at ? ` · last used ${new Date(k.last_used_at * 1000).toLocaleDateString()}` : " · never used"}
                        </p>
                      </div>
                      <Button variant="destructive" size="icon-sm" aria-label={`Revoke ${k.name || "Unnamed"}`} onClick={() => setRevokeTarget(k.id)}><IconTrash size={14} /></Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="recall" className="fade-in">
          {embStatus && embError && <p role="alert" className="mt-3 text-sm text-destructive">{embError}</p>}
          <div className="flex flex-col gap-4 pt-3">
            <p className="text-sm text-muted-foreground">
              Optional semantic recall. Configure <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">CHIBAKO_EMBEDDING_*</code>{" "}
              to fuse vector search with keyword search. When unset, this stays off and no note content leaves the server.
            </p>
            {!embStatus ? (
              <div className="flex flex-col items-start gap-3">
                {embLoading ? <LoadingSkeleton rows={2}>Loading Recall status…</LoadingSkeleton> : <>
                  <p role="alert" className="text-sm text-destructive">{embError || "Recall status is unavailable."}</p>
                  <Button variant="outline" onClick={loadEmbeddings}>Refresh status</Button>
                </>}
              </div>
            ) : !embStatus.enabled ? (
              <Alert>
                <AlertDescription>
                  Embeddings are disabled. Set <code>CHIBAKO_EMBEDDING_PROVIDER</code> and{" "}
                  <code>CHIBAKO_EMBEDDING_API_KEY</code> (any OpenAI-compatible <code>/v1/embeddings</code> endpoint), then restart the server.
                </AlertDescription>
              </Alert>
            ) : (
              <>
                <Card>
                  <CardContent className="flex flex-col gap-1 pt-4">
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Provider</span>
                      <span className="text-sm font-medium">
                        {embStatus.provider} · {embStatus.model}
                        {embStatus.dim ? ` (${embStatus.dim}d)` : ""}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Indexed</span>
                      <span className="text-sm font-medium">{embStatus.indexed} / {embStatus.total}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Stale</span>
                      <span className="text-sm font-medium">{embStatus.stale}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Stored vectors</span>
                      <span className="text-sm font-medium">{embStatus.rows}</span>
                    </div>
                    {embStatus.last_indexed_at && (
                      <div className="flex items-center justify-between">
                        <span className="text-sm text-muted-foreground">Last indexed</span>
                        <span className="text-sm">{new Date(embStatus.last_indexed_at * 1000).toLocaleString()}</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
                {embStatus.last_error && (
                  <Alert variant="destructive">
                    <AlertDescription>Last error: {embStatus.last_error}</AlertDescription>
                  </Alert>
                )}
                <div className="flex items-center gap-2">
                  <Button onClick={runReindex} loading={reindexing} disabled={embLoading}>
                    {reindexing ? "Reindexing…" : "Reindex now"}
                  </Button>
                  <Button variant="outline" onClick={loadEmbeddings} loading={embLoading} disabled={reindexing}>
                    Refresh status
                  </Button>
                </div>
              </>
            )}
          </div>
        </TabsContent>

        <TabsContent value="password" className="fade-in">
          <form className="flex max-w-sm flex-col gap-3 pt-3" onSubmit={(event) => { event.preventDefault(); void runAction("password", () => changePassword(event)); }}>
            {pwMsg && (
              <Alert variant={pwMsg.ok ? "default" : "destructive"} className={pwMsg.ok ? "border-success/30 bg-success/10 text-success" : undefined}>
                <AlertDescription>{pwMsg.text}</AlertDescription>
              </Alert>
            )}
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="pw-current">Current password</FieldLabel>
                <Input id="pw-current" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} required />
              </Field>
              <Field>
                <FieldLabel htmlFor="pw-next">New password</FieldLabel>
                <Input id="pw-next" type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} placeholder="At least 15 characters" minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} autoComplete="new-password" required />
              </Field>
            </FieldGroup>
            <div><Button type="submit" loading={pending === "password"} disabled={!!pending}>Update password</Button></div>
          </form>
        </TabsContent>
        <TabsContent value="updates" className="fade-in">
          <UpdatesPanel />
        </TabsContent>
        <TabsContent value="install" className="fade-in">
          <InstallAppPanel />
        </TabsContent>
      </Tabs>

      <div className="mt-8 border-t border-border pt-4">
        <Button variant="ghost" loading={pending === "logout"} disabled={!!pending} onClick={() => void runAction("logout", async () => {
          const response = await fetch("/api/logout", { method: "POST" });
          if (!response.ok) throw new Error("Could not sign out. Try again.");
          router.push("/login");
        })}>
          Sign out
        </Button>
      </div>
      <ConfirmDialog
        open={revokeTarget !== null}
        onOpenChange={(o) => !o && setRevokeTarget(null)}
        title="Revoke this key?"
        description="Agents using it will lose access immediately."
        confirmLabel="Revoke key"
        destructive
        onConfirm={() => runAction("revoke", revoke)}
      />
      <ConfirmDialog
        open={restoreConfirm}
        onOpenChange={setRestoreConfirm}
        title="Restore default schema?"
        description="Your current knowledge-schema edits will be lost."
        confirmLabel="Restore default"
        onConfirm={() => runAction("restore", restoreDefaultSchema)}
      />
    </div>
  );
}
