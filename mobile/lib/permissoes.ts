// Espelho de app/lib/permissoes.ts (web/). É a mesma regra de negócio —
// mantenha os dois em sincronia até essa lógica ser migrada pra
// packages/types ou um novo pacote compartilhado. O servidor (resolverStaffMobile,
// possuiAcessoRota) usa a versão web: se as duas divergirem, o app mostra uma
// aba que o servidor recusa (ou esconde uma que ele aceitaria).
export const normalizarPermissao = (permissaoBruta: string): string => {
  const p = (permissaoBruta || '').toUpperCase().trim();

  if (p.includes('ADMINISTRATIVO') || p === 'ADM') return 'ADMINISTRATIVO';

  // Diretoria e Gerência são categorias próprias de acesso de rota.
  if (p.includes('DIR')) return 'DIRETORIA';
  if (p.includes('GEREN')) return 'GERENCIA';
  if (p.includes('ADMIN')) return 'ADMINISTRADOR';

  if (p.includes('FINAN')) return 'FINANCEIRO';
  if (p.includes('OPER')) return 'OPERACIONAL';
  if (p.includes('ESTOQ')) return 'ESTOQUE';
  if (p.includes('EDIT')) return 'EDITOR';
  if (p.includes('GESTOR')) return 'GESTORES';

  // Setores livres (RH, DEMONSTRACAO etc.) passam intactos, como no web.
  if (p) return p;

  return 'USUARIO';
};
