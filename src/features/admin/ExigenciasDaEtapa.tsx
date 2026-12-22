import {
  DESCRICOES_TIPO_RESPOSTA,
  ROTULOS_TIPO_RESPOSTA,
  TIPOS_COM_EXIGENCIAS,
  type Etapa,
} from '../../../compartilhado/formulario';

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
 * combinação, com pelo menos um. O que não é exigido continua podendo ser
 * anexado.
 *
 * Etapa de outro tipo (valor, texto, escolha…) não é mais criada por aqui: a
 * que já existe mostra o tipo e segue funcionando.
 */
export function ExigenciasDaEtapa({ etapa, onChange }: Props) {
  if (!TIPOS_COM_EXIGENCIAS.includes(etapa.tipoResposta)) {
    return (
      <div>
        <p className="text-base font-semibold">Resposta exigida do montador</p>
        <p className="text-base">{ROTULOS_TIPO_RESPOSTA[etapa.tipoResposta]}</p>
        <p className="text-sm text-abb-gray">{DESCRICOES_TIPO_RESPOSTA[etapa.tipoResposta]}</p>
      </div>
    );
  }

  const exigencias = lerExigencias(etapa);
  const marcadas = OPCOES.filter((o) => exigencias[o.id]).length;

  return (
    <fieldset className="space-y-2">
      <legend className="text-base font-semibold">Resposta exigida do montador</legend>
      <p className="text-sm text-abb-gray">
        Marque pelo menos uma. A etapa só conta como respondida com tudo o que estiver marcado.
      </p>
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
