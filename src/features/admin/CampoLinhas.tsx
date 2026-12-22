import { useState } from 'react';
import { CampoTexto } from '../../shared/componentes/Campos';

interface Props {
  rotulo: string;
  /** Linhas gravadas na etapa. Só a lista inicial é lida: ver `CampoLinhas`. */
  linhas: string[];
  /** Recebe a lista sem linhas vazias e sem espaços nas pontas. */
  onChange: (linhas: string[]) => void;
}

/**
 * Campo de várias linhas em que cada linha vira um item da lista.
 *
 * O texto digitado fica em estado próprio e só a lista limpa sobe para a
 * etapa. Limpar o que está na tela apagaria o espaço e o Enter assim que
 * fossem digitados. O pai deve montá-lo com `key` da etapa.
 */
export function CampoLinhas({ rotulo, linhas, onChange }: Props) {
  const [texto, setTexto] = useState(() => linhas.join('\n'));

  return (
    <CampoTexto
      rotulo={rotulo}
      multilinha
      valor={texto}
      onChange={(v) => {
        setTexto(v);
        onChange(v.split('\n').map((l) => l.trim()).filter(Boolean));
      }}
    />
  );
}
