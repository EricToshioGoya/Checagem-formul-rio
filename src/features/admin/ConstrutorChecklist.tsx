import { useCallback, useEffect, useRef, useState } from 'react';
import {
  codigoDe,
  idsDaDefinicao,
  novaEtapa,
  novaSecao,
  type DefinicaoFormulario,
  type Etapa,
  type MidiaApoio,
  type Secao,
} from '../../../compartilhado/formulario';
import { infoDoTipo, type TipoChecklistApi } from '../../../compartilhado/tiposChecklist';
import { api, ErroApi } from '../../core/api/cliente';
import { novoUid } from '../../core/db/db';
import {
  ehApoioDoServidor,
  ehPdfDeApoio,
  ehVideo,
  enviarImagemApoio,
  enviarPdfApoio,
  enviarVideoApoio,
} from '../../core/media/apoio';
import { ehImagem } from '../../core/media/imagem';
import { ImagemApoio, LinkPdfApoio, VideoApoio } from '../../shared/componentes/ImagemApoio';
import { plural } from '../../../compartilhado/plural';
import { useSalvamentoAutomatico } from '../../shared/hooks/useSalvamentoAutomatico';
import { Botao } from '../../shared/componentes/Botao';
import { CampoTexto } from '../../shared/componentes/Campos';
import { Confirmacao } from '../../shared/componentes/Confirmacao';
import { Aviso, Carregando, Erro, Vazio } from '../../shared/componentes/Estado';
import { IconeVoltar } from '../../shared/componentes/Icones';
import { CampoLinhas } from './CampoLinhas';
import { EditorOpcoes } from './EditorOpcoes';
import { ExigenciasDaEtapa } from './ExigenciasDaEtapa';
import { CertificadoDoChecklist } from './CertificadoDoChecklist';
import { PublicacaoDoChecklist, type RevisaoPublicada } from './PublicacaoDoChecklist';

interface Props {
  formId: string;
  painelNome: string;
  /** Tipos de verificação cadastrados, para trocar o tipo do checklist. */
  tipos: readonly TipoChecklistApi[];
  onVoltar: () => void;
  /** Avisa a lista de painéis que as contagens mudaram. */
  onAlterado: () => void;
}

/** Como o servidor entrega o checklist para edição. */
interface FormularioEmEdicao {
  definicao: DefinicaoFormulario;
  ativo: boolean;
  /** Versão aberta: a gravação só vale sobre ela. */
  versao: number;
  /** Ids que o checklist já teve, inclusive os excluídos. */
  idsUsados: string[];
  pendente: boolean;
  revisoes: RevisaoPublicada[];
}

/** O que a gravação automática leva ao servidor. */
interface Pendente {
  definicao: DefinicaoFormulario;
  ativo: boolean;
}

const campoSelect =
  'min-h-12 w-full rounded-md border border-abb-line bg-white px-3 text-base text-abb-black focus:border-abb-red';

/**
 * Construtor do checklist de um painel.
 *
 * É aqui que o checklist ganha forma: as seções (S1, S2…), as verificações de
 * cada uma (S1.1, S1.2…) e, para cada verificação, o que o montador terá de
 * entregar — check, foto e vídeo, em qualquer combinação, ou um valor, um texto
 * ou uma escolha. O que se grava vai para o servidor como rascunho; os
 * montadores aprovados naquele painel recebem o que é publicado.
 *
 * Remover uma verificação não renumera as vizinhas: apagar a S1.5 deixa a S1.6
 * onde está, e a próxima criada é a S1.8 se a maior for a S1.7. Os ids saem
 * impressos no relatório e são citados em conversa — renumerar em silêncio
 * faria o papel de ontem falar de outra etapa. Pela mesma razão, o id de um
 * item excluído não volta.
 *
 * Recarregar monta o editor do zero: nada da edição recusada fica na fila.
 */
export function ConstrutorChecklist(props: Props) {
  const [abertura, setAbertura] = useState(0);
  return <Editor key={abertura} {...props} onRecarregar={() => setAbertura((n) => n + 1)} />;
}

function Editor({
  formId,
  painelNome,
  tipos,
  onVoltar,
  onAlterado,
  onRecarregar,
}: Props & { onRecarregar: () => void }) {
  const [definicao, setDefinicao] = useState<DefinicaoFormulario | null>(null);
  const [ativo, setAtivo] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [abertas, setAbertas] = useState<Set<string>>(new Set());
  const [secaoParaExcluir, setSecaoParaExcluir] = useState<Secao | null>(null);
  const [etapaParaExcluir, setEtapaParaExcluir] = useState<{ secaoId: string; etapa: Etapa } | null>(null);
  const entradaImagem = useRef<HTMLInputElement>(null);
  const entradaVideo = useRef<HTMLInputElement>(null);
  const entradaPdf = useRef<HTMLInputElement>(null);
  /** Etapa que recebe a imagem escolhida no seletor de arquivo. */
  const alvoImagem = useRef<{ secaoId: string; etapaId: string } | null>(null);
  const [enviandoImagem, setEnviandoImagem] = useState<string | null>(null);
  /**
   * A definição mais recente, para o que termina depois de uma espera (o envio
   * da imagem): o estado capturado no início já pode estar velho.
   */
  const atual = useRef<DefinicaoFormulario | null>(null);
  /** O mesmo para "Disponível para os montadores": o fim de um envio não volta o valor. */
  const ativoAtual = useRef(true);
  const versao = useRef(0);
  const idsUsados = useRef(new Set<string>());
  /** Identifica esta janela: uma resposta perdida na rede não vira conflito com ela mesma. */
  const edicaoUid = useRef(novoUid());
  /** Uma gravação por vez: a seguinte precisa da versão que a anterior devolveu. */
  const filaDeGravacao = useRef<Promise<unknown>>(Promise.resolve());
  /** O servidor recusou a gravação: daqui em diante só recarregando. */
  const [recusa, setRecusa] = useState<string | null>(null);
  const recusado = useRef(false);
  const [revisoes, setRevisoes] = useState<RevisaoPublicada[]>([]);
  const [pendente, setPendente] = useState(false);

  /** 409: outra pessoa gravou antes, ou o código já foi usado. */
  const anotarRecusa = (e: unknown) => {
    if (!(e instanceof ErroApi) || e.status !== 409) return;
    recusado.current = true;
    setRecusa(e.message);
  };

  const gravar = useCallback(
    ({ definicao: nova, ativo: ligado }: Pendente) => {
      const enviar = async () => {
        if (recusado.current) throw new Error('Gravação recusada: recarregue o checklist.');
        try {
          const r = await api.put<{ versao: number; formulario: { pendente: boolean } }>(`/api/admin/formularios/${formId}`, {
            nome: nova.nome,
            ativo: ligado,
            definicao: nova,
            versaoBase: versao.current,
            edicaoUid: edicaoUid.current,
          });
          versao.current = r.versao;
          setPendente(r.formulario.pendente);
        } catch (e) {
          anotarRecusa(e);
          throw e;
        }
        onAlterado();
      };
      const esta = filaDeGravacao.current.then(enviar);
      filaDeGravacao.current = esta.catch(() => undefined);
      return esta;
    },
    [formId, onAlterado],
  );

  const { estado, agendar, descarregar } = useSalvamentoAutomatico(gravar);

  useEffect(() => {
    let vivo = true;
    api
      .get<FormularioEmEdicao>(`/api/admin/formularios/${formId}`)
      .then(({ definicao: d, ativo: ligado, versao: aberta, idsUsados: usados, pendente: falta, revisoes: lista }) => {
        if (!vivo) return;
        atual.current = d;
        versao.current = aberta;
        idsUsados.current = new Set(usados);
        ativoAtual.current = ligado;
        setAtivo(ligado);
        setPendente(falta);
        setRevisoes(lista);
        setDefinicao(d);
      })
      .catch((e: unknown) =>
        setErro(e instanceof Error ? e.message : 'Falha ao abrir o checklist.'),
      );
    return () => {
      vivo = false;
    };
  }, [formId]);

  // Sair da tela sem perder o que estava na fila dos 500 ms.
  useEffect(() => () => void descarregar(), [descarregar]);

  /** Aplica a mudança na tela na hora e agenda a gravação. */
  const alterar = (nova: DefinicaoFormulario) => {
    // Depois da recusa nada mais é gravado: o texto fica na tela, para copiar.
    if (recusado.current) return;
    setErro(null);
    for (const id of idsDaDefinicao(nova)) idsUsados.current.add(id);
    atual.current = nova;
    setDefinicao(nova);
    agendar({ definicao: nova, ativo: ativoAtual.current });
  };

  const publicar = async (motivo: string) => {
    if (!(await descarregar())) throw new Error('As últimas alterações não foram gravadas. Corrija e tente de novo.');
    await filaDeGravacao.current;
    try {
      const r = await api.post<{ revisao: string; dataRevisao: string; versao: number; revisoes: RevisaoPublicada[] }>(
        `/api/admin/formularios/${formId}/publicacao`,
        { motivo, versaoBase: versao.current, edicaoUid: edicaoUid.current },
      );
      versao.current = r.versao;
      setPendente(false);
      setRevisoes(r.revisoes);
      if (atual.current) {
        atual.current = { ...atual.current, revisao: r.revisao, dataRevisao: r.dataRevisao };
        setDefinicao(atual.current);
      }
      onAlterado();
    } catch (e) {
      anotarRecusa(e);
      throw e;
    }
  };

  const alterarAtivo = (ligado: boolean) => {
    if (recusado.current) return;
    ativoAtual.current = ligado;
    setAtivo(ligado);
    if (atual.current) agendar({ definicao: atual.current, ativo: ligado });
  };

  const alterarSecoes = (fn: (secoes: Secao[]) => Secao[]) => {
    if (!definicao) return;
    alterar({ ...definicao, secoes: fn(definicao.secoes) });
  };

  const alterarSecao = (secaoId: string, mudanca: Partial<Secao>) =>
    alterarSecoes((secoes) =>
      secoes.map((s) => (s.id === secaoId ? { ...s, ...mudanca } : s)),
    );

  const alterarEtapa = (secaoId: string, etapaId: string, mudanca: Partial<Etapa>) =>
    alterarSecoes((secoes) =>
      secoes.map((s) =>
        s.id !== secaoId
          ? s
          : { ...s, etapas: s.etapas.map((e) => (e.id === etapaId ? { ...e, ...mudanca } : e)) },
      ),
    );

  const mover = <T,>(lista: T[], indice: number, direcao: -1 | 1): T[] => {
    const destino = indice + direcao;
    if (destino < 0 || destino >= lista.length) return lista;
    const copia = [...lista];
    [copia[indice], copia[destino]] = [copia[destino], copia[indice]];
    return copia;
  };

  const alterarMidia = (
    secaoId: string,
    etapa: Etapa,
    indice: number,
    mudanca: Partial<MidiaApoio> | null,
  ) => {
    const midias = [...(etapa.midiaApoio ?? [])];
    if (mudanca === null) midias.splice(indice, 1);
    else if (indice >= midias.length) midias.push({ tipo: 'imagem', src: '', ...mudanca });
    else midias[indice] = { ...midias[indice], ...mudanca };
    alterarEtapa(secaoId, etapa.id, { midiaApoio: midias });
  };

  const enviarMidia = async (arquivo: File, tipo: 'imagem' | 'video' | 'pdf') => {
    const alvo = alvoImagem.current;
    alvoImagem.current = null;
    if (!alvo) return;
    const confere = tipo === 'imagem' ? ehImagem(arquivo) : tipo === 'video' ? ehVideo(arquivo) : ehPdfDeApoio(arquivo);
    if (!confere) {
      setErro(
        tipo === 'imagem'
          ? 'Escolha um arquivo de imagem (JPEG, PNG…).'
          : tipo === 'video'
            ? 'Escolha um arquivo de vídeo (MP4, WebM ou MOV).'
            : 'Escolha um arquivo PDF.',
      );
      return;
    }
    setEnviandoImagem(`${alvo.secaoId}/${alvo.etapaId}`);
    try {
      const src =
        tipo === 'imagem'
          ? await enviarImagemApoio(arquivo)
          : tipo === 'video'
            ? await enviarVideoApoio(arquivo)
            : await enviarPdfApoio(arquivo);
      const d = atual.current;
      if (!d) return;
      alterar({
        ...d,
        secoes: d.secoes.map((s) =>
          s.id !== alvo.secaoId
            ? s
            : {
                ...s,
                etapas: s.etapas.map((e) =>
                  e.id !== alvo.etapaId
                    ? e
                    : { ...e, midiaApoio: [...(e.midiaApoio ?? []), { tipo, src }] },
                ),
              },
        ),
      });
    } catch (e) {
      const nome = tipo === 'imagem' ? 'a imagem' : tipo === 'video' ? 'o vídeo' : 'o PDF';
      setErro(
        e instanceof Error ? `Não foi possível enviar ${nome}: ${e.message}` : `Falha ao enviar ${nome}.`,
      );
    } finally {
      setEnviandoImagem(null);
    }
  };

  if (erro && !definicao) return <Erro detalhe={erro} />;
  if (!definicao) return <Carregando mensagem="Abrindo o checklist…" />;

  const totalEtapas = definicao.secoes.reduce((n, s) => n + s.etapas.length, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Botao variante="texto" onClick={onVoltar} aria-label="Voltar">
          <IconeVoltar />
        </Botao>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-abb-gray">{painelNome}</p>
          <h1 className="truncate text-xl font-bold">{definicao.nome}</h1>
        </div>
        <span className="text-sm text-abb-gray">
          {estado === 'salvando' || estado === 'pendente'
            ? 'Gravando…'
            : estado === 'salvo'
              ? 'Rascunho gravado'
              : estado === 'erro'
                ? 'Falha ao gravar'
                : ''}
        </span>
      </div>

      {recusa ? (
        <div role="alert" className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-3xl space-y-3 rounded-lg border-2 border-abb-red bg-red-50 p-4 shadow-xl">
          <p className="text-base font-bold">{recusa}</p>
          <p className="text-base">
            Suas últimas mudanças não foram gravadas. Copie o que quiser aproveitar e recarregue para continuar na
            versão atual.
          </p>
          <Botao variante="primario" onClick={onRecarregar}>
            Recarregar checklist
          </Botao>
        </div>
      ) : null}

      <div className="rounded-lg border border-abb-line bg-white p-4 space-y-3">
        <CampoTexto
          rotulo="Nome do checklist"
          valor={definicao.nome}
          onChange={(v) => alterar({ ...definicao, nome: v })}
        />
        <p className="text-sm text-abb-gray">
          {plural(definicao.secoes.length, 'seção', 'seções')} · {plural(totalEtapas, 'verificação', 'verificações')}
        </p>

        <div>
          <label htmlFor="tipo-checklist" className="mb-1 block text-base font-semibold">
            Tipo de verificação
          </label>
          <select
            id="tipo-checklist"
            className={campoSelect}
            value={definicao.tipo}
            onChange={(e) => alterar({ ...definicao, tipo: e.target.value })}
          >
            {tipos.some((t) => t.id === definicao.tipo) ? null : (
              <option value={definicao.tipo}>{infoDoTipo(definicao.tipo).rotulo}</option>
            )}
            {tipos.map((t) => (
              <option key={t.id} value={t.id}>
                {t.rotulo}
              </option>
            ))}
          </select>
        </div>

        <CertificadoDoChecklist
          definicao={definicao}
          onAlterar={(mudanca) => {
            if (atual.current) alterar({ ...atual.current, ...mudanca });
          }}
        />

        <label className="flex items-center gap-2 text-base">
          <input
            type="checkbox"
            className="size-5 accent-abb-red"
            checked={ativo}
            onChange={(e) => alterarAtivo(e.target.checked)}
          />
          <span>
            Disponível para os montadores
            <span className="block text-sm text-abb-gray">
              Desmarcado, o checklist some do aparelho dos montadores sem ser
              apagado daqui. Vale na hora, sem publicar.
            </span>
          </span>
        </label>
      </div>

      <PublicacaoDoChecklist revisoes={revisoes} pendente={pendente} onPublicar={publicar} />

      <input
        ref={entradaImagem}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="Imagem de apoio"
        onChange={(e) => {
          const arquivo = e.target.files?.[0];
          e.target.value = '';
          if (arquivo) void enviarMidia(arquivo, 'imagem');
        }}
      />

      <input
        ref={entradaVideo}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
        className="hidden"
        aria-label="Vídeo de apoio"
        onChange={(e) => {
          const arquivo = e.target.files?.[0];
          e.target.value = '';
          if (arquivo) void enviarMidia(arquivo, 'video');
        }}
      />

      <input
        ref={entradaPdf}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        aria-label="PDF de apoio"
        onChange={(e) => {
          const arquivo = e.target.files?.[0];
          e.target.value = '';
          if (arquivo) void enviarMidia(arquivo, 'pdf');
        }}
      />

      {erro ? <Erro titulo="Erro" detalhe={erro} /> : null}

      {definicao.secoes.length === 0 ? (
        <Vazio titulo="Checklist ainda vazio">
          Comece criando a primeira seção — por exemplo “Estrutura” ou
          “Barramentos”. Dentro dela ficam as verificações que o montador vai
          conferir no painel.
        </Vazio>
      ) : null}

      {definicao.secoes.map((secao, indiceSecao) => {
        const aberta = abertas.has(secao.id);
        return (
          <section key={secao.id} className="rounded-lg border border-abb-line bg-white">
            <div className="flex min-h-14 items-center gap-2 px-3">
              <button
                type="button"
                onClick={() =>
                  setAbertas((s) => {
                    const novo = new Set(s);
                    if (novo.has(secao.id)) novo.delete(secao.id);
                    else novo.add(secao.id);
                    return novo;
                  })
                }
                aria-expanded={aberta}
                className="flex flex-1 items-center gap-2 py-2 text-left"
              >
                <span className="rounded bg-abb-black px-2 py-1 text-sm font-bold text-white">
                  {codigoDe(secao)}
                </span>
                <span className="text-base font-bold">{secao.titulo}</span>
                <span className="text-sm text-abb-gray">
                  {plural(secao.etapas.length, 'verificação', 'verificações')}
                </span>
              </button>
              <div className="flex shrink-0 gap-1">
                <Botao
                  onClick={() => alterarSecoes((s) => mover(s, indiceSecao, -1))}
                  disabled={indiceSecao === 0}
                  aria-label={`Mover seção ${secao.id} para cima`}
                >
                  ↑
                </Botao>
                <Botao
                  onClick={() => alterarSecoes((s) => mover(s, indiceSecao, 1))}
                  disabled={indiceSecao === definicao.secoes.length - 1}
                  aria-label={`Mover seção ${secao.id} para baixo`}
                >
                  ↓
                </Botao>
                <Botao variante="perigo" onClick={() => setSecaoParaExcluir(secao)}>
                  Excluir
                </Botao>
              </div>
            </div>

            {aberta ? (
              <div className="space-y-4 border-t border-abb-line p-4">
                <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
                  <CampoTexto
                    rotulo="Código da seção"
                    valor={secao.codigo ?? ''}
                    placeholder={secao.id}
                    maxLength={20}
                    onChange={(v) => alterarSecao(secao.id, { codigo: v.trim() ? v : undefined })}
                  />
                  <CampoTexto
                    rotulo="Título da seção"
                    valor={secao.titulo}
                    onChange={(v) => alterarSecao(secao.id, { titulo: v })}
                  />
                </div>

                {secao.etapas.map((etapa, indiceEtapa) => (
                  <article
                    key={etapa.id}
                    className={[
                      'space-y-3 rounded-md border p-3',
                      etapa.ativa === false
                        ? 'border-abb-line bg-neutral-100'
                        : 'border-abb-line',
                    ].join(' ')}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded bg-abb-black px-2 py-1 text-sm font-bold text-white">
                        {codigoDe(etapa)}
                      </span>
                      <div className="flex flex-wrap gap-1">
                        <Botao
                          onClick={() =>
                            alterarSecao(secao.id, {
                              etapas: mover(secao.etapas, indiceEtapa, -1),
                            })
                          }
                          disabled={indiceEtapa === 0}
                          aria-label={`Mover ${etapa.id} para cima`}
                        >
                          ↑
                        </Botao>
                        <Botao
                          onClick={() =>
                            alterarSecao(secao.id, {
                              etapas: mover(secao.etapas, indiceEtapa, 1),
                            })
                          }
                          disabled={indiceEtapa === secao.etapas.length - 1}
                          aria-label={`Mover ${etapa.id} para baixo`}
                        >
                          ↓
                        </Botao>
                        <Botao
                          onClick={() =>
                            alterarEtapa(secao.id, etapa.id, { ativa: etapa.ativa === false })
                          }
                        >
                          {etapa.ativa === false ? 'Ativar' : 'Desativar'}
                        </Botao>
                        <Botao
                          variante="perigo"
                          onClick={() => setEtapaParaExcluir({ secaoId: secao.id, etapa })}
                          aria-label={`Excluir ${etapa.id}`}
                        >
                          Excluir
                        </Botao>
                      </div>
                    </div>

                    <div className="sm:max-w-[10rem]">
                      <CampoTexto
                        rotulo="Código da verificação"
                        valor={etapa.codigo ?? ''}
                        placeholder={etapa.id}
                        maxLength={20}
                        onChange={(v) =>
                          alterarEtapa(secao.id, etapa.id, { codigo: v.trim() ? v : undefined })
                        }
                      />
                    </div>

                    <CampoTexto
                      rotulo="O que verificar"
                      multilinha
                      valor={etapa.descricao}
                      onChange={(v) => alterarEtapa(secao.id, etapa.id, { descricao: v })}
                    />

                    <ExigenciasDaEtapa
                      etapa={etapa}
                      onChange={(mudanca) => alterarEtapa(secao.id, etapa.id, mudanca)}
                    />

                    {etapa.tipoResposta === 'selecao' ? (
                      <EditorOpcoes
                        key={etapa.id}
                        opcoes={etapa.opcoes ?? []}
                        onChange={(opcoes) => alterarEtapa(secao.id, etapa.id, { opcoes })}
                      />
                    ) : null}

                    {etapa.tipoResposta === 'numero' ? (
                      <CampoTexto
                        rotulo="Unidade"
                        valor={etapa.unidade ?? ''}
                        placeholder="mm, V, N·m…"
                        onChange={(v) =>
                          alterarEtapa(secao.id, etapa.id, { unidade: v || undefined })
                        }
                      />
                    ) : null}

                    {etapa.tipoResposta === 'grade_numerica' && !etapa.grade ? (
                      <Aviso>
                        Grade de medições precisa das linhas e colunas, que hoje só
                        se definem importando o JSON.
                      </Aviso>
                    ) : null}

                    <CampoLinhas
                      key={`detalhes-${etapa.id}`}
                      rotulo="Detalhes (um por linha)"
                      linhas={etapa.detalhes ?? []}
                      onChange={(detalhes) => alterarEtapa(secao.id, etapa.id, { detalhes })}
                    />

                    <CampoLinhas
                      key={`ajuda-${etapa.id}`}
                      rotulo="Descrição completa da ajuda (?) — um parágrafo por linha"
                      linhas={etapa.descricaoCompleta ?? []}
                      onChange={(paragrafos) =>
                        alterarEtapa(secao.id, etapa.id, {
                          descricaoCompleta: paragrafos.length ? paragrafos : undefined,
                        })
                      }
                    />

                    <div className="space-y-2">
                      <p className="text-base font-semibold">
                        Imagem, vídeo ou PDF de apoio{' '}
                        <span className="font-normal text-abb-gray">(opcional)</span>
                      </p>
                      <p className="text-sm text-abb-gray">
                        Aparece na etapa para o montador comparar com o painel.
                      </p>
                      {(etapa.midiaApoio ?? []).map((midia, i) =>
                        ehApoioDoServidor(midia.src) ? (
                          <div
                            key={midia.src}
                            className="grid items-start gap-2 rounded border border-abb-line p-2 sm:grid-cols-[10rem_1fr_auto]"
                          >
                            {midia.tipo === 'pdf' ? (
                              <div className="flex h-28 w-full items-center justify-center rounded border border-abb-line bg-neutral-50">
                                <LinkPdfApoio
                                  src={midia.src}
                                  className="font-semibold text-abb-red underline"
                                >
                                  Abrir PDF
                                </LinkPdfApoio>
                              </div>
                            ) : midia.tipo === 'video' ? (
                              <VideoApoio
                                src={midia.src}
                                className="h-28 w-full rounded border border-abb-line bg-black object-contain"
                              />
                            ) : (
                              <ImagemApoio
                                src={midia.src}
                                alt={midia.legenda || `Imagem de apoio da ${etapa.id}`}
                                className="h-28 w-full rounded border border-abb-line object-contain"
                              />
                            )}
                            <CampoTexto
                              valor={midia.legenda ?? ''}
                              placeholder="Legenda (opcional)"
                              onChange={(v) =>
                                alterarMidia(secao.id, etapa, i, { legenda: v || undefined })
                              }
                            />
                            <Botao
                              variante="perigo"
                              onClick={() => alterarMidia(secao.id, etapa, i, null)}
                            >
                              Remover
                            </Botao>
                          </div>
                        ) : (
                          <div
                            key={i}
                            className="grid gap-2 rounded border border-abb-line p-2 sm:grid-cols-[9rem_1fr_auto]"
                          >
                            <select
                              className={campoSelect}
                              aria-label="Tipo de mídia"
                              value={midia.tipo}
                              onChange={(e) =>
                                alterarMidia(secao.id, etapa, i, {
                                  tipo: e.target.value as MidiaApoio['tipo'],
                                })
                              }
                            >
                              <option value="imagem">imagem</option>
                              <option value="video">vídeo</option>
                              <option value="pdf">pdf</option>
                            </select>
                            <CampoTexto
                              valor={midia.src}
                              placeholder="/media/sen-plus/arquivo.png"
                              onChange={(v) => alterarMidia(secao.id, etapa, i, { src: v })}
                            />
                            <Botao
                              variante="perigo"
                              onClick={() => alterarMidia(secao.id, etapa, i, null)}
                            >
                              Remover
                            </Botao>
                            <CampoTexto
                              valor={midia.legenda ?? ''}
                              placeholder="Legenda"
                              onChange={(v) => alterarMidia(secao.id, etapa, i, { legenda: v })}
                            />
                          </div>
                        ),
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Botao
                          disabled={enviandoImagem !== null}
                          onClick={() => {
                            alvoImagem.current = { secaoId: secao.id, etapaId: etapa.id };
                            entradaImagem.current?.click();
                          }}
                        >
                          {enviandoImagem === `${secao.id}/${etapa.id}` ? 'Enviando…' : 'Adicionar imagem'}
                        </Botao>
                        <Botao
                          disabled={enviandoImagem !== null}
                          onClick={() => {
                            alvoImagem.current = { secaoId: secao.id, etapaId: etapa.id };
                            entradaVideo.current?.click();
                          }}
                        >
                          Adicionar vídeo
                        </Botao>
                        <Botao
                          disabled={enviandoImagem !== null}
                          onClick={() => {
                            alvoImagem.current = { secaoId: secao.id, etapaId: etapa.id };
                            entradaPdf.current?.click();
                          }}
                        >
                          Adicionar PDF
                        </Botao>
                      </div>
                    </div>
                  </article>
                ))}

                <Botao
                  variante="primario"
                  onClick={() =>
                    alterarSecao(secao.id, { etapas: [...secao.etapas, novaEtapa(secao, idsUsados.current)] })
                  }
                >
                  Adicionar verificação
                </Botao>
              </div>
            ) : null}
          </section>
        );
      })}

      <Botao
        variante="primario"
        larguraTotal
        onClick={() => {
          const nova = novaSecao(definicao.secoes, idsUsados.current);
          alterarSecoes((s) => [...s, nova]);
          setAbertas((s) => new Set(s).add(nova.id));
        }}
      >
        Adicionar seção
      </Botao>

      <Confirmacao
        aberto={secaoParaExcluir !== null}
        titulo="Excluir seção"
        mensagem={
          secaoParaExcluir
            ? `Excluir a seção ${secaoParaExcluir.id} — ${secaoParaExcluir.titulo} apaga também ${plural(secaoParaExcluir.etapas.length, 'a verificação', 'as verificações')} dentro dela.\n\nO que os montadores já preencheram nos aparelhos não é apagado.`
            : ''
        }
        textoConfirmar="Excluir"
        onCancelar={() => setSecaoParaExcluir(null)}
        onConfirmar={() => {
          if (secaoParaExcluir) {
            alterarSecoes((s) => s.filter((x) => x.id !== secaoParaExcluir.id));
          }
          setSecaoParaExcluir(null);
        }}
      />

      <Confirmacao
        aberto={etapaParaExcluir !== null}
        titulo="Excluir verificação"
        mensagem={
          etapaParaExcluir
            ? `${codigoDe(etapaParaExcluir.etapa)} — ${etapaParaExcluir.etapa.descricao}\n\nO código ${etapaParaExcluir.etapa.id} não será usado de novo neste checklist, e o que os montadores já preencheram não é apagado.\n\nPara tirá-la só por um tempo, use Desativar.`
            : ''
        }
        textoConfirmar="Excluir"
        onCancelar={() => setEtapaParaExcluir(null)}
        onConfirmar={() => {
          if (etapaParaExcluir) {
            const { secaoId, etapa } = etapaParaExcluir;
            alterarSecoes((secoes) =>
              secoes.map((s) =>
                s.id === secaoId ? { ...s, etapas: s.etapas.filter((e) => e.id !== etapa.id) } : s,
              ),
            );
          }
          setEtapaParaExcluir(null);
        }}
      />
    </div>
  );
}
