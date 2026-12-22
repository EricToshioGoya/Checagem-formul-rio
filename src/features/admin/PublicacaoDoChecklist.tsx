import { useState } from 'react';
import { Botao } from '../../shared/componentes/Botao';
import { CampoTexto } from '../../shared/componentes/Campos';
import { Aviso } from '../../shared/componentes/Estado';
import { Modal } from '../../shared/componentes/Modal';
import { dataHoraBr } from '../../shared/utils/texto';

/** Uma revisão publicada, como o servidor a devolve. */
export interface RevisaoPublicada {
  revisao: string;
  motivo: string;
  publicadoEm: number;
  publicadoPor: string | null;
}

interface Props {
  /** Da mais nova para a mais antiga; vazia antes da primeira publicação. */
  revisoes: readonly RevisaoPublicada[];
  /** O construtor tem alterações que os montadores ainda não recebem. */
  pendente: boolean;
  /** Grava o que faltar e publica; rejeita com a mensagem a mostrar. */
  onPublicar: (motivo: string) => Promise<void>;
}

/**
 * Situação do checklist para os montadores. O construtor grava um rascunho a
 * cada pausa; o montador só recebe o que é publicado, e cada publicação vira
 * uma revisão com motivo, data e autor.
 */
export function PublicacaoDoChecklist({ revisoes, pendente, onPublicar }: Props) {
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [publicando, setPublicando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const emUso = revisoes[0];

  const publicar = async () => {
    setPublicando(true);
    setErro(null);
    try {
      await onPublicar(motivo.trim());
      setAberto(false);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível publicar a revisão.');
    } finally {
      setPublicando(false);
    }
  };

  return (
    <section className="space-y-3 rounded-lg border border-abb-line bg-white p-4" aria-label="Publicação">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-bold">
            {emUso ? `Revisão em uso pelos montadores: ${emUso.revisao}` : 'Checklist ainda não publicado'}
          </p>
          <p className="text-sm text-abb-gray">
            {emUso
              ? `Em uso desde ${dataHoraBr(emUso.publicadoEm)}${emUso.publicadoPor ? ` · publicada por ${emUso.publicadoPor}` : ''}.`
              : 'Os montadores só recebem este checklist depois da primeira publicação.'}
          </p>
        </div>
        <Botao
          variante="primario"
          disabled={!pendente}
          onClick={() => {
            setErro(null);
            setMotivo(emUso ? '' : 'Emissão inicial');
            setAberto(true);
          }}
        >
          Publicar revisão
        </Botao>
      </div>

      {emUso && pendente ? (
        <Aviso>Alterações não publicadas: os montadores continuam com a {emUso.revisao} até você publicar.</Aviso>
      ) : null}

      {revisoes.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-base font-semibold">Histórico de revisões ({revisoes.length})</summary>
          <ul className="mt-2 divide-y divide-abb-line border-t border-abb-line">
            {revisoes.map((r) => (
              <li key={r.revisao} className="py-2 text-base">
                <span className="font-semibold">{r.revisao}</span> — {r.motivo}
                <span className="block text-sm text-abb-gray">
                  {dataHoraBr(r.publicadoEm)}
                  {r.publicadoPor ? ` · ${r.publicadoPor}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <Modal
        aberto={aberto}
        titulo="Publicar revisão"
        onFechar={() => !publicando && setAberto(false)}
        rodape={
          <>
            <Botao disabled={publicando} onClick={() => setAberto(false)}>
              Cancelar
            </Botao>
            <Botao
              variante="primario"
              disabled={publicando || motivo.trim().length < 3}
              onClick={() => void publicar()}
            >
              {publicando ? 'Publicando…' : 'Publicar'}
            </Botao>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-base">
            Os montadores passam a receber esta versão na próxima conexão. As respostas já dadas são mantidas.
          </p>
          <CampoTexto
            rotulo="Motivo da revisão"
            valor={motivo}
            onChange={setMotivo}
            placeholder="Ex.: Incluída a etapa S4.6"
            maxLength={300}
            obrigatorio
            autoFoco
          />
          {erro ? (
            <p className="text-base font-semibold text-abb-red" role="alert">
              {erro}
            </p>
          ) : null}
        </div>
      </Modal>
    </section>
  );
}
