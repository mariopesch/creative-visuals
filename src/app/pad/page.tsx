import type { Metadata } from "next";
import PadView from "@/components/game/PadView";

export const metadata: Metadata = { title: "Lichtwerk – Controller" };

export default function PadPage() {
  return <PadView />;
}
