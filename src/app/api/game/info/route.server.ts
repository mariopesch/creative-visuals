import { networkInterfaces } from "node:os";
import { CORS } from "../cors";

// Game relay: tells the host under which addresses phones on the same network can reach this server.
// In a container the server only sees its internal addresses; LICHTWERK_PUBLIC_URL (e.g.
// http://192.168.1.20:3000 or https://lichtwerk.example.org) says where phones really find it.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request) {
  const url = new URL(request.url);
  const hostHeader = request.headers.get("host") ?? url.host;
  const port = hostHeader.includes(":") ? hostHeader.split(":").pop()! : url.port;
  const addresses: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal) addresses.push(a.address);
    }
  }
  // private LAN ranges first (192.168.x.x is the usual school / home Wi-Fi)
  const rank = (ip: string) => (ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : ip.startsWith("172.") ? 2 : 3);
  addresses.sort((a, b) => rank(a) - rank(b));
  const publicUrl = /^https?:\/\//.test(process.env.LICHTWERK_PUBLIC_URL ?? "") ? process.env.LICHTWERK_PUBLIC_URL!.replace(/\/+$/, "") : null;
  return Response.json({ addresses, port, protocol: url.protocol.replace(":", ""), publicUrl }, { headers: CORS });
}
