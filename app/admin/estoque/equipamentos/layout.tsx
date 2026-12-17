// Limite das Server Actions desta página (ver node_modules/next/dist/docs/.../route-segment-config/maxDuration.md).
// A "Carga de saldos do P2S", que pedia 300 s, saiu em 2026-12-17; 60 s bastam.
export const maxDuration = 60;

export default function EquipamentosLayout({ children }: { children: React.ReactNode }) {
  return children;
}
