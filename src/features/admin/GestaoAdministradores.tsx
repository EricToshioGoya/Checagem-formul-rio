import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type AdministradorApi, type PainelResponsaveisApi, type PedidoAdminApi } from '../../core/api/cliente';
import { useSessao } from '../../core/api/SessaoContexto';
import { Avatar } from '../../shared/componentes/Avatar';
import { AvisoFlutuante } from '../../shared/componentes/AvisoFlutuante';
import { Botao } from '../../shared/componentes/Botao';
import { Confirmacao } from '../../shared/componentes/Confirmacao';
import { Carregando, Erro } from '../../shared/componentes/Estado';
import { IconeChave } from '../../shared/componentes/Icones';
import { dataBr, duracaoCurta } from '../../shared/utils/texto';
import { ModalPaineisAdmin } from './ModalPaineisAdmin';
import { sessaoAdminAcabou } from './sessaoAdmin';

const RELEITURA_MS = 30_000;

interface Dados {
  administradores: AdministradorApi[];
  paineis: PainelResponsaveisApi[];
  pedidos: PedidoAdminApi[];
}

interface Props {
  onSessaoVencida: () => void;
  onAlterado?: () => void;
  /** Abre a aba Histórico, onde ficam as decisões anteriores. */
  onAbrirHistorico?: () => void;
}

/**
 * Quem administra o sistema, e quem pediu para administrar.
 *
 * Ninguém se promove sozinho: quem cria conta de administrador entra aqui
 * como pedido, e outro administrador aprova ou recusa. Tirar alguém do papel
 * derruba a sessão de administrador dessa pessoa na hora.
 */
export function GestaoAdministradores({ onSessaoVencida, onAlterado, onAbrirHistorico }: Props) {
  const { usuario } = useSessao();
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<number | null>(null);
  const [paraAprovar, setParaAprovar] = useState<PedidoAdminApi | null>(null);
  const [paraRemover, setParaRemover] = useState<AdministradorApi | null>(null);
  const [editandoPaineis, setEditandoPaineis] = useState<AdministradorApi | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const temporizador = useRef<number | undefined>(undefined);

  const carregar = useCallback(async () => {
    try {
      setDados(await api.get<Dados>('/api/admin/administradores'));
      setErro(null);
    } catch (e) {
      if (sessaoAdminAcabou(e)) onSessaoVencida();
      else setErro(e instanceof Error ? e.message : 'Não foi possível ler os administradores.');
    }
  }, [onSessaoVencida]);

  useEffect(() => {
    void carregar();
    // Um pedido novo aparece sem recarregar a página.
    const releitura = window.setInterval(() => {
      if (document.visibilityState === 'visible') void carregar();
    }, RELEITURA_MS);
    return () => window.clearInterval(releitura);
  }, [carregar]);

  useEffect(() => () => window.clearTimeout(temporizador.current), []);

  const avisar = (texto: string) => {
    setAviso(texto);
    onAlterado?.();
    window.clearTimeout(temporizador.current);
    temporizador.current = window.setTimeout(() => setAviso(null), 3500);
  };

  /** Executa a ação, relê a lista e confirma — ou mostra o erro. */
  const agir = async (id: number, acao: () => Promise<unknown>, sucesso: string) => {
    setOcupado(id);
    try {
      await acao();
      await carregar();
      avisar(sucesso);
    } catch (e) {
      if (sessaoAdminAcabou(e)) onSessaoVencida();
      else setErro(e instanceof Error ? e.message : 'Não foi possível concluir.');
    } finally {
      setOcupado(null);
    }
  };

  const decidir = (pedido: PedidoAdminApi, aprovar: boolean) => {
    setParaAprovar(null);
    const nome = pedido.usuario.nome.split(' ')[0];
    void agir(
      pedido.id,
      () => api.post(`/api/admin/pedidos-admin/${pedido.id}/decisao`, { aprovar }),
      aprovar ? `${nome} agora tem acesso de administrador.` : `Pedido de ${nome} recusado.`,
    );
  };

  const remover = (admin: AdministradorApi) => {
    setParaRemover(null);
    void agir(
      admin.id,
      () => api.delete(`/api/admin/administradores/${admin.id}`),
      `${admin.nome.split(' ')[0]} não tem mais acesso de administrador.`,
    );
  };

  const paineisGravados = (admin: AdministradorApi) => {
    setEditandoPaineis(null);
    void carregar();
    avisar(`Painéis de ${admin.nome.split(' ')[0]} atualizados.`);
  };

  const fecharPaineis = useCallback(() => setEditandoPaineis(null), []);
  const cancelarAprovar = useCallback(() => setParaAprovar(null), []);
  const cancelarRemover = useCallback(() => setParaRemover(null), []);

  if (!dados && !erro) return <Carregando mensagem="Lendo os administradores…" />;

  const pendentes = dados?.pedidos.filter((p) => p.status === 'pendente') ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold">Administradores</h2>
        <p className="text-base text-abb-gray">
          Quem administra o sistema e por quais painéis cada um é responsável. Cada administrador
          vê e decide só o que é dos painéis dele.
        </p>
      </div>

      {erro ? <Erro detalhe={erro} /> : null}

      {dados ? (
        <>
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 text-base font-bold">
              Pedidos para ser administrador
              {pendentes.length > 0 ? (
                <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-sky-500 px-1.5 text-sm font-bold text-white">
                  {pendentes.length}
                </span>
              ) : null}
            </h3>

            {pendentes.length === 0 ? (
              <p className="rounded-xl border border-dashed border-abb-line bg-white px-4 py-3 text-center text-sm text-abb-gray">
                Nenhum pedido aguardando. Quem criar uma conta de administrador
                aparece aqui para você aprovar.
              </p>
            ) : (
              <ul className="space-y-2">
                {pendentes.map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-200 bg-white px-3 py-2.5 shadow-sm motion-safe:animate-surgir"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar nome={p.usuario.nome} chave={p.usuario.email} pequeno />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{p.usuario.nome}</p>
                        <p className="truncate text-xs text-abb-gray">{p.usuario.email}</p>
                        <p className="mt-0.5 text-xs text-abb-gray">
                          Pediu há {duracaoCurta(Date.now() - p.criadoEm)} · conta criada em{' '}
                          {dataBr(p.usuario.criadoEm)}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <Botao
                        tamanho="compacto"
                        variante="primario"
                        disabled={ocupado === p.id}
                        onClick={() => setParaAprovar(p)}
                      >
                        Aprovar
                      </Botao>
                      <Botao
                        tamanho="compacto"
                        variante="perigo"
                        disabled={ocupado === p.id}
                        onClick={() => decidir(p, false)}
                      >
                        Recusar
                      </Botao>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-base font-bold">
              Administradores ({dados.administradores.length})
            </h3>
            <ul className="divide-y divide-abb-line/70 overflow-hidden rounded-xl border border-abb-line bg-white shadow-sm">
              {dados.administradores.map((a) => {
                const souEu = a.id === usuario?.id;
                const dele = dados.paineis.filter((p) => a.painelIds.includes(p.id));
                return (
                  <li key={a.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <div className="flex min-w-0 flex-1 basis-full items-center gap-3 sm:basis-0">
                      <Avatar nome={a.nome} chave={a.email} pequeno />
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 truncate text-sm font-semibold">
                          {a.nome}
                          {souEu ? (
                            <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-bold text-abb-gray">
                              você
                            </span>
                          ) : null}
                        </p>
                        <p className="truncate text-xs text-abb-gray">{a.email}</p>
                      </div>
                    </div>
                    <p className="flex items-center gap-1.5 text-xs text-abb-gray">
                      <IconeChave className="h-3.5 w-3.5 shrink-0" />
                      {a.aprovadoEm === null
                        ? 'Administrador inicial'
                        : a.aprovadoPor
                          ? `Aprovado por ${a.aprovadoPor} em ${dataBr(a.aprovadoEm)}`
                          : `Promovido no servidor em ${dataBr(a.aprovadoEm)}`}
                    </p>
                    <Botao
                      tamanho="compacto"
                      disabled={ocupado === a.id || dados.paineis.length === 0}
                      aria-label={`Editar painéis de ${a.nome}`}
                      onClick={() => setEditandoPaineis(a)}
                    >
                      Editar painéis
                    </Botao>
                    {souEu ? null : (
                      <Botao
                        tamanho="compacto"
                        variante="perigo"
                        disabled={ocupado === a.id}
                        onClick={() => setParaRemover(a)}
                      >
                        Remover
                      </Botao>
                    )}
                    <div className="flex w-full flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-abb-gray">Responsável por:</span>
                      {dele.length === 0 ? (
                        <span className="font-semibold text-abb-gray">nenhum painel</span>
                      ) : (
                        dele.map((p) => (
                          <span key={p.id} className="rounded-full bg-neutral-100 px-2 py-0.5 font-semibold">
                            {p.nome}
                          </span>
                        ))
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {onAbrirHistorico ? (
            <p className="text-sm text-abb-gray">
              Aprovações, recusas e remoções anteriores estão no{' '}
              <button
                type="button"
                className="font-semibold text-abb-red underline"
                onClick={onAbrirHistorico}
              >
                Histórico
              </button>
              .
            </p>
          ) : null}
        </>
      ) : null}

      <Confirmacao
        aberto={paraAprovar !== null}
        titulo="Aprovar administrador"
        mensagem={
          paraAprovar
            ? `${paraAprovar.usuario.nome} passa a poder cadastrar painéis, gerir contas e aprovar outros administradores. Acessos, aprovações e documentos ficam restritos aos painéis que você atribuir em Editar painéis.\n\nConfira se ${paraAprovar.usuario.email} é mesmo dessa pessoa: a conta não passa por confirmação de e-mail.`
            : ''
        }
        textoConfirmar="Aprovar"
        onConfirmar={() => paraAprovar && decidir(paraAprovar, true)}
        onCancelar={cancelarAprovar}
      />

      <Confirmacao
        aberto={paraRemover !== null}
        titulo="Remover administrador"
        mensagem={
          paraRemover
            ? `${paraRemover.nome} perde agora o acesso de administrador, e a sessão de administração cai na hora.\n\nA conta continua valendo para entrar como montador, e pode pedir o papel de novo.`
            : ''
        }
        textoConfirmar="Remover"
        onConfirmar={() => paraRemover && remover(paraRemover)}
        onCancelar={cancelarRemover}
      />

      {editandoPaineis && dados ? (
        <ModalPaineisAdmin
          key={editandoPaineis.id}
          admin={editandoPaineis}
          paineis={dados.paineis}
          administradores={dados.administradores}
          onGravado={() => paineisGravados(editandoPaineis)}
          onFechar={fecharPaineis}
          onSessaoVencida={onSessaoVencida}
        />
      ) : null}

      <AvisoFlutuante texto={aviso} />
    </div>
  );
}
