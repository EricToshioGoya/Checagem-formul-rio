import {
  DESCRICOES_TIPO_RESPOSTA,
  ROTULOS_TIPO_RESPOSTA,
  TIPOS_COM_EXIGENCIAS,
  type Etapa,
  type TipoResposta,
} from '../../../compartilhado/formulario';

/** Opção da lista que reúne os tipos de check, foto e vídeo; as caixas definem o que é exigido. */
const CHECK_FOTO_VIDEO = 'check-foto-video';

/** Os outros tipos que o construtor oferece. */
const OUTROS_TIPOS: readonly TipoResposta[] = ['numero', 'texto', 'selecao'];

const campoSelect =
  'min-h-12 w-full rounded-md border border-abb-line bg-white px-3 text-base text-abb-black focus:border-abb-red';

interface Exigencias {
  check: boolean;
  foto: boolean;
  video: boolean;
}

interface Props {
  etapa: Etapa;
  onChange: (mudanca: Partial<Etapa>) => void;
}

const OPCOES: ReadonlyArray<{ id: keyof Exigencias; rotulo: string; descricao: string }> = [
  { id: 'check', rotulo: 'Check obrigatório', descricao: 'O montador marca “verificado”.' },
  { id: 'foto', rotulo: 'Foto obrigatória', descricao: 'O montador anexa pelo menos uma foto.' },
  { id: 'video', rotulo: 'Vídeo obrigatório', descricao: 'O montador anexa pelo menos um vídeo.' },
];

function lerExigencias(etapa: Etapa): Exigencias {
  return {
    check: etapa.tipoResposta !== 'foto',
    foto: etapa.fotoObrigatoria === true,
    video: etapa.videoObrigatorio === true,
  };
}

/** O check mora no tipo da etapa; a foto e o vídeo, nas marcas próprias. */
function gravarExigencias({ check, foto, video }: Exigencias): Partial<Etapa> {
  return {
    tipoResposta: check ? 'check_com_foto' : 'foto',
    fotoObrigatoria: foto,
    videoObrigatorio: video,
  };
}

/**
 * O que o montador precisa entregar na etapa: check, foto e vídeo, em qualquer
 * combinação, ou então um valor, um texto ou uma escolha.
 *
 * PDF e grade não são oferecidos, mas aparecem na etapa que já os usa, para os
 * checklists existentes não quebrarem.
 */
export function ExigenciasDaEtapa({ etapa, onChange }: Props) {
  const comExigencias = TIPOS_COM_EXIGENCIAS.includes(etapa.tipoResposta);
  const outros =
    comExigencias || OUTROS_TIPOS.includes(etapa.tipoResposta)
      ? OUTROS_TIPOS
      : [...OUTROS_TIPOS, etapa.tipoResposta];

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`tipo-${etapa.id}`} className="mb-1 block text-base font-semibold">
          Resposta exigida do montador
        </label>
        <select
          id={`tipo-${etapa.id}`}
          aria-describedby={`tipo-ajuda-${etapa.id}`}
          className={campoSelect}
          value={comExigencias ? CHECK_FOTO_VIDEO : etapa.tipoResposta}
          onChange={(e) =>
            onChange(
              e.target.value === CHECK_FOTO_VIDEO
                ? gravarExigencias({ check: true, foto: false, video: false })
                : {
                    tipoResposta: e.target.value as TipoResposta,
                    fotoObrigatoria: false,
                    videoObrigatorio: false,
                  },
            )
          }
        >
          <option value={CHECK_FOTO_VIDEO}>Check, foto e vídeo</option>
          {outros.map((t) => (
            <option key={t} value={t}>
              {ROTULOS_TIPO_RESPOSTA[t]}
            </option>
          ))}
        </select>
        <p id={`tipo-ajuda-${etapa.id}`} className="mt-1 text-sm text-abb-gray">
          {comExigencias
            ? 'Marque abaixo pelo menos uma exigência. A etapa só conta como respondida com tudo o que estiver marcado.'
            : DESCRICOES_TIPO_RESPOSTA[etapa.tipoResposta]}
        </p>
      </div>

      {comExigencias ? <CaixasDeExigencia etapa={etapa} onChange={onChange} /> : null}
    </div>
  );
}

/** Pelo menos uma marcada. O que não é exigido continua podendo ser anexado. */
function CaixasDeExigencia({ etapa, onChange }: Props) {
  const exigencias = lerExigencias(etapa);
  const marcadas = OPCOES.filter((o) => exigencias[o.id]).length;

  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">O que é obrigatório</legend>
      {OPCOES.map((o) => (
        <label key={o.id} className="flex items-start gap-2 text-base">
          <input
            type="checkbox"
            className="mt-0.5 size-5 shrink-0 accent-abb-red"
            checked={exigencias[o.id]}
            // A última marcada não sai: a etapa sempre exige alguma coisa.
            disabled={exigencias[o.id] && marcadas === 1}
            onChange={(e) => onChange(gravarExigencias({ ...exigencias, [o.id]: e.target.checked }))}
          />
          <span>
            {o.rotulo}
            <span className="block text-sm text-abb-gray">{o.descricao}</span>
          </span>
        </label>
      ))}
      {etapa.tipoResposta === 'check' ? (
        <p className="text-sm text-abb-gray">
          Etapa criada sem área de anexos. Marcar foto ou vídeo libera os anexos.
        </p>
      ) : marcadas === 0 ? (
        <p className="text-sm text-abb-gray">
          Etapa criada na regra anterior: qualquer arquivo anexado (foto, vídeo ou PDF) basta.
        </p>
      ) : null}
    </fieldset>
  );
}
