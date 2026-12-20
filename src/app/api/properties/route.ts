import { NextRequest } from "next/server";
import { resolveProperties } from "@/features/collections/collections";
import { hasScope } from "@/server/auth/api-key-authorization";
import { withAuth, withAuthAny } from "@/lib/api";
import { getPropertyDefs, setPropertyDefs, PropertySchemaError } from "@/lib/properties";

export const GET = withAuthAny(["schema:read","notes:read"], async (req, scopes) => {
  const params = req.nextUrl.searchParams;
  const note_id = params.get("note_id") ?? undefined;
  const folder = params.get("folder") ?? undefined;
  if (note_id !== undefined || folder !== undefined) {
    if (!hasScope(scopes,"notes:read")) return Response.json({error:"Forbidden"},{status:403});
    if ((note_id !== undefined && folder !== undefined) || note_id === "" || folder === "" || (note_id?.length ?? 0) > 100 || (folder?.length ?? 0) > 512)
      return Response.json({error:"Choose one note or folder."},{status:400});
    return Response.json(resolveProperties({note_id,folder}));
  }
  if (!hasScope(scopes,"schema:read")) return Response.json({error:"Forbidden"},{status:403});
  return Response.json({ properties: getPropertyDefs() });
});

export const PUT = withAuth("schema:write", async (req: NextRequest) => {
  const body = await req.json().catch(() => ({}));
  try {
    const properties = setPropertyDefs(body.properties);
    return Response.json({ properties });
  } catch (e) {
    if (e instanceof PropertySchemaError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
});
