import { codigoDe } from '../../../compartilhado/formulario';
import { useState } from 'react';
import { Modal } from '../../shared/componentes/Modal';
import { Aviso } from '../../shared/componentes/Estado';
import type { Etapa } from '../../core/forms/tipos';
import { ehApoioDoServidor } from '../../core/media/apoio';
import { ImagemApoio, LinkPdfApoio, VideoApoio } from '../../shared/componentes/ImagemApoio';
import { TabelaReferencia } from './TabelaReferencia';

interface Props {
  etapa: Etapa | null;
  onFechar: () => void;
}

const base = import.meta.env.BASE_URL;

/**
 * Resolve o caminho do arquivo de apoio dentro da aplicação.
 *
 * Nada aqui sai para a rede externa: o schema já recusa esquema e `//`, e esta
 * função só monta o caminho relativo à base da publicação.
 */
function caminho(src: string): string {
  return `${base}${src.replace(/^\/+/, '')}`;
}

/**
 * Conteúdo de apoio da etapa: imagem, vídeo ou manual em PDF.
 * Arquivo ausente não quebra a tela — mostra que ainda não foi cadastrado,
 * onde a administração o envia e o caminho esperado (guia para quem for
 * recortar as imagens).
 */
export function ModalApoio({ etapa, onFechar }: Props) {
  const [falhas, setFalhas] = useState<Record<string, boolean>>({});
  if (!etapa) return null;
  const midias = etapa.midiaApoio ?? [];
  const completa = etapa.descricaoCompleta ?? [];

  return (
    <Modal aberto titulo={`Ajuda — etapa ${codigoDe(etapa)}`} largura="larga" onFechar={onFechar}>
      <div className="space-y-4">
        {completa.length ? (
          // Texto integral do protocolo: já traz as observações e as seções
          // dos documentos de referência, por isso substitui resumo e detalhes.
          <div className="space-y-2 text-base">
            {completa.map((paragrafo, i) => (
              <p key={i} className={i === 0 ? 'font-semibold' : undefined}>
                {paragrafo}
              </p>
            ))}
          </div>
        ) : (
          <>
            <p className="text-base font-semibold">{etapa.descricao}</p>

            {etapa.detalhes?.length ? (
              <ul className="list-disc space-y-1 pl-5 text-base">
                {etapa.detalhes.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            ) : null}

            {etapa.referencia ? (
              <p className="text-base text-abb-gray">Referência: {etapa.referencia}</p>
            ) : null}
          </>
        )}

        {etapa.tabelaReferencia ? <TabelaReferencia tabela={etapa.tabelaReferencia} /> : null}

        {midias.length === 0 ? (
          <Aviso>Esta etapa ainda não tem conteúdo de apoio cadastrado.</Aviso>
        ) : (
          midias.map((m, i) => {
            const url = caminho(m.src);
            const falhou = falhas[m.src];
            return (
              <figure key={i} className="space-y-2">
                {falhou && ehApoioDoServidor(m.src) ? (
                  <Aviso>
                    {m.tipo === 'video' ? 'Vídeo ainda não baixado' : m.tipo === 'pdf' ? 'PDF ainda não baixado' : 'Imagem ainda não baixada'} neste
                    aparelho. Abra a lista de
                    painéis com conexão para baixá-la.
                  </Aviso>
                ) : falhou ? (
                  <Aviso>
                    O arquivo de apoio desta etapa ainda não foi cadastrado. A administração pode enviá-lo
                    em Administração › Painéis e checklists, na etapa {codigoDe(etapa)}.
                    <br />
                    <span className="text-sm">
                      Arquivo esperado: <code className="break-all">{m.src}</code>
                    </span>
                  </Aviso>
                ) : m.tipo === 'imagem' ? (
                  <ImagemApoio
                    src={m.src}
                    alt={m.legenda ?? `Referência da etapa ${codigoDe(etapa)}`}
                    className="mx-auto block h-auto max-h-[70vh] w-auto max-w-full rounded-md border border-abb-line bg-white object-contain"
                    onFalha={() => setFalhas((f) => (f[m.src] ? f : { ...f, [m.src]: true }))}
                  />
                ) : m.tipo === 'video' && ehApoioDoServidor(m.src) ? (
                  <VideoApoio
                    src={m.src}
                    className="w-full rounded-md border border-abb-line bg-black"
                    onFalha={() => setFalhas((f) => (f[m.src] ? f : { ...f, [m.src]: true }))}
                  />
                ) : m.tipo === 'video' ? (
                  <video
                    src={url}
                    controls
                    playsInline
                    className="w-full rounded-md border border-abb-line bg-black"
                    onError={() => setFalhas((f) => ({ ...f, [m.src]: true }))}
                  />
                ) : ehApoioDoServidor(m.src) ? (
                  <LinkPdfApoio
                    src={m.src}
                    className="inline-flex min-h-12 items-center rounded-md border border-abb-line-botao bg-abb-offwhite px-4 font-semibold text-abb-red hover:bg-abb-offwhite-hover"
                    onFalha={() => setFalhas((f) => (f[m.src] ? f : { ...f, [m.src]: true }))}
                  >
                    Abrir manual em PDF
                  </LinkPdfApoio>
                ) : (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-12 items-center rounded-md border border-abb-line-botao bg-abb-offwhite px-4 font-semibold text-abb-red hover:bg-abb-offwhite-hover"
                  >
                    Abrir manual em PDF
                  </a>
                )}
                {m.legenda ? (
                  <figcaption className="text-center text-sm text-abb-gray">{m.legenda}</figcaption>
                ) : null}
              </figure>
            );
          })
        )}
      </div>
    </Modal>
  );
}
