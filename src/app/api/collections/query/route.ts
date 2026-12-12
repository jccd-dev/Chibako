import { withAuth } from "@/lib/api";
import { queryCollection } from "@/features/collections/views";

export const GET = withAuth("notes:read", async (req) => {
  const params = req.nextUrl.searchParams;
  const page = params.has("page") ? Number(params.get("page")) : 1;
  return Response.json(
    queryCollection(
      params.get("folder") ?? "",
      params.get("view") ?? "all",
      page,
      params.get("group") ?? undefined,
    ),
  );
});
