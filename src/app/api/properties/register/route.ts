import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api";
import { registerPropertyDef, PropertySchemaError } from "@/lib/properties";

export const POST = withAuth("schema:write", async (req: NextRequest) => {
  const body = await req.json().catch(() => ({}));
  if (!body || typeof body !== "object" || typeof body.name !== "string") {
    return Response.json({ error: "name is required" }, { status: 400 });
  }
  try {
    const property = registerPropertyDef({
      name: body.name,
      type: typeof body.type === "string" ? body.type : "string",
      options: Array.isArray(body.options) ? body.options.filter((o: unknown): o is string => typeof o === "string") : undefined,
    });
    return Response.json({ property });
  } catch (e) {
    if (e instanceof PropertySchemaError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
});