import { useState } from 'react';
import { api, type AdministradorApi, type PainelResponsaveisApi } from '../../core/api/cliente';
import { Botao } from '../../shared/componentes/Botao';
import { Erro } from '../../shared/componentes/Estado';
import { Modal } from '../../shared/componentes/Modal';
import { sessaoAdminAcabou } from './sessaoAdmin';

interface Props {
  admin: AdministradorApi;
  paineis: PainelResponsaveisApi[];
  administradores: AdministradorApi[];
  onGravado: () => void;
  onFechar: () => void;
  onSessaoVencida: () => void;
}

/** Escolhe os painéis de que um administrador é responsável. */
export function ModalPaineisAdmin({
  admin,
  paineis,
  administradores,
  onGravado,
  onFechar,
  onSessaoVencida,
}: Props) {
  const [marcados, setMarcados] = useState<number[]>(admin.painelIds);
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const mudou =
    marcados.length !== admin.painelIds.length || marcados.some((id) => !admin.painelIds.includes(id));

  const gravar = async () => {
    setErro(null);
    setGravando(true);
    try {
      await api.put(`/api/admin/administradores/${admin.id}/paineis`, { painelIds: marcados });
      onGravado();
    } catch (e) {
      if (sessaoAdminAcabou(e)) onSessaoVencida();
      else setErro(e instanceof Error ? e.message : 'Não foi possível gravar os painéis.');
      setGravando(false);
    }
  };

  return (
    <Modal
      aberto
      titulo={`Painéis de ${admin.nome}`}
      onFechar={onFechar}
      rodape={
        <>
          <Botao onClick={onFechar}>Cancelar</Botao>
          <Botao variante="primario" disabled={gravando || !mudou} onClick={() => void gravar()}>
            {gravando ? 'Gravando…' : 'Gravar'}
          </Botao>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-abb-gray">
          O administrador vê e administra só os painéis marcados: acessos, aprovações, certificados,
          documentos e checklists. Também recebe os avisos deles e os preenche sem pedir acesso.
        </p>
        <div className="space-y-1.5">
          {paineis.map((p) => {
            const outros = p.responsaveis.filter((e) => e !== admin.email);
            // O servidor também recusa: todo painel precisa de um responsável.
            const unico = admin.painelIds.includes(p.id) && outros.length === 0;
            const nomes = outros.map((e) => administradores.find((a) => a.email === e)?.nome ?? e);
            return (
              <label
                key={p.id}
                className="flex min-h-12 items-center gap-3 rounded-md border border-abb-line bg-white px-3 py-1.5"
              >
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={marcados.includes(p.id)}
                  disabled={unico || gravando}
                  onChange={(e) =>
                    setMarcados((m) => (e.target.checked ? [...m, p.id] : m.filter((id) => id !== p.id)))
                  }
                />
                <span className="min-w-0">
                  <span className="block text-base font-semibold">{p.nome}</span>
                  <span className="block text-sm text-abb-gray">
                    {unico
                      ? 'Único responsável: atribua outro administrador antes de retirar.'
                      : nomes.length
                        ? `Também responsável: ${nomes.join(', ')}`
                        : 'Sem responsável'}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        {erro ? <Erro detalhe={erro} /> : null}
      </div>
    </Modal>
  );
}
