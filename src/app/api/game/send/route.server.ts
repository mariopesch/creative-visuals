import { deliver } from "@/lib/game/hub";
import { isClientId, isRoomCode, type RelayPost } from "@/lib/game/protocol";
import { CORS } from "../cors";

// Game relay: hosts and phones send their messages here; they arrive at the other side's event stream.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY = 16 * 1024;

export async function POST(request: Request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return new Response("too large", { status: 413, headers: CORS });
  let body: RelayPost;
  try {
    body = JSON.parse(text) as RelayPost;
  } catch {
    return new Response("bad request", { status: 400, headers: CORS });
  }
  if (
    !body ||
    !isRoomCode(body.room) ||
    !isClientId(body.id) ||
    (body.role !== "host" && body.role !== "pad") ||
    (body.to !== undefined && !isClientId(body.to)) ||
    !body.msg ||
    typeof body.msg !== "object"
  ) {
    return new Response("bad request", { status: 400, headers: CORS });
  }
  const ok = deliver(body.room, body.role, body.id, body.msg, body.to);
  return new Response(null, { status: ok ? 204 : 404, headers: CORS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
