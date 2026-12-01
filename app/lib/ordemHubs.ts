// app/lib/ordemHubs.ts
// Ordem dos cartões de um hub (2026-12-01) — tabela parametros_hub_ordem,
// editada em Parâmetros → Permissões → Ordem dos Hubs. Usado pelo
// useModuleAccess (todos os hubs) e pela própria aba de ordenação.

/**
 * Cartões com posição salva vêm primeiro, na ordem salva. Os que não têm
 * posição (cartão novo, criado depois de a ordem ser salva) vêm no fim, na
 * ordem padrão da lista. Sem nenhuma posição salva, a lista fica como está.
 */
export function ordenarModulos<T extends { link: string }>(modulos: T[], ordem: Record<string, number>): T[] {
  if (!ordem || Object.keys(ordem).length === 0) return modulos;
  const comPosicao = modulos.filter(m => ordem[m.link] !== undefined).sort((a, b) => ordem[a.link] - ordem[b.link]);
  const semPosicao = modulos.filter(m => ordem[m.link] === undefined);
  return [...comPosicao, ...semPosicao];
}
