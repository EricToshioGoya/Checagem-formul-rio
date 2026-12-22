import './ambiente.js';
import { promoverAdmin } from './admin.js';
import { banco } from './banco.js';
import { desativarConta, excluirConta } from './contas.js';
import { ErroHttp } from './erroHttp.js';
import { emailSchema } from './esquemas.js';
import { verificarPublicacao } from './publicacao.js';

/**
 * Socorro e manutenção pela linha de comando, na máquina do servidor:
 *
 *   npm run admin -- listar                       administradores
 *   npm run admin -- promover pessoa@empresa.com  dá o papel de administrador
 *   npm run admin -- desativar pessoa@empresa.com bloqueia a conta (dados ficam)
 *   npm run admin -- excluir pessoa@empresa.com   exclui a conta e os dados dela
 *   npm run admin -- verificar                    "pronto para publicar?"
 *
 * Quem chega aqui já tem acesso à máquina e ao arquivo do banco, então não há
 * senha de aplicação a pedir.
 */

const [comando, argumento] = process.argv.slice(2);

async function contaPorEmail(bruto: string | undefined): Promise<{ id: number; papel: string; email: string }> {
  const r = emailSchema.safeParse(bruto ?? '');
  if (!r.success) {
    console.error(`Informe o e-mail: npm run admin -- ${comando} pessoa@empresa.com`);
    process.exit(1);
  }
  const conta = (await banco.prepare('SELECT id, papel, email FROM usuarios WHERE email = ?').get(r.data)) as
    | { id: number; papel: string; email: string }
    | undefined;
  if (!conta) {
    console.error(`Não existe conta com ${r.data}.`);
    process.exit(1);
  }
  return conta;
}

/** Regra recusada (ex.: único responsável de um painel): mostra o motivo e sai. */
async function ouSair<T>(acao: Promise<T>): Promise<T> {
  try {
    return await acao;
  } catch (erro) {
    if (!(erro instanceof ErroHttp)) throw erro;
    console.error(erro.message);
    process.exit(1);
  }
}

async function listar(): Promise<void> {
  const linhas = (await banco
      .prepare("SELECT nome, email, ativo FROM usuarios WHERE papel = 'admin' ORDER BY nome")
      .all()) as Array<{ nome: string; email: string; ativo: number }>;
  if (linhas.length === 0) console.log('Nenhum administrador.');
  for (const l of linhas) console.log(`${l.email}  (${l.nome})${l.ativo ? '' : '  [desativada]'}`);
}

async function promover(bruto: string | undefined): Promise<void> {
  const conta = await contaPorEmail(bruto);
  if (conta.papel === 'admin') {
    console.log(`${conta.email} já é administrador.`);
    return;
  }
  // Mesma regra da tela, sem autor (o histórico mostra "Sistema"); o socorro
  // também religa a conta, que a tela não faz.
  await promoverAdmin(conta.id, null, { reativar: true });
  console.log(`${conta.email} agora é administrador.`);
}

switch (comando) {
  case 'listar':
    await listar();
    break;
  case 'promover':
    await promover(argumento);
    break;
  case 'desativar': {
    const conta = await contaPorEmail(argumento);
    await ouSair(desativarConta(conta.id, null));
    console.log(`${conta.email} desativada. As sessões abertas caíram.`);
    break;
  }
  case 'excluir': {
    const conta = await contaPorEmail(argumento);
    const { paineis } = await ouSair(excluirConta(conta.id, null));
    console.log(`${conta.email} excluída.`);
    if (paineis.length) console.log(`Deixou de ser responsável por: ${paineis.join(', ')}.`);
    break;
  }
  case 'verificar': {
    const itens = await verificarPublicacao();
    for (const i of itens) console.log(`${i.ok ? '✓' : '⚠'} ${i.item}: ${i.detalhe}`);
    const pendentes = itens.filter((i) => !i.ok).length;
    console.log(pendentes ? `\n${pendentes} item(ns) a resolver antes de publicar.` : '\nPronto para publicar.');
    break;
  }
  default:
    console.log(
      'Uso:\n  npm run admin -- listar\n  npm run admin -- promover pessoa@empresa.com\n' +
        '  npm run admin -- desativar pessoa@empresa.com\n  npm run admin -- excluir pessoa@empresa.com\n' +
        '  npm run admin -- verificar',
    );
    process.exit(comando ? 1 : 0);
}
