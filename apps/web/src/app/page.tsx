import type { NodeType, RunStatus } from '@flowforge/engine';
import Link from 'next/link';
import { Menu } from '@/landing/Menu';
import { RouteDemo } from '@/landing/RouteDemo';
import { Brand } from '@/ui/Brand';
import { Station } from '@/ui/Station';
import { RunBadge } from '@/ui/Status';
import './landing.css';

const MOVEMENTS: { type: NodeType; title: string; text: string }[] = [
  {
    type: 'trigger.webhook',
    title: 'Arraste',
    text: 'Leve para a tela o gatilho, a condição e as ações. Pelo teclado ou pelo toque, também dá para inserir com um clique.',
  },
  { type: 'flow.if', title: 'Conecte', text: 'Ligue as saídas Sim, Não, Outra opção e Erro. Uma ligação impossível é recusada com o motivo.' },
  {
    type: 'action.record',
    title: 'Automatize',
    text: 'Teste com dados de exemplo e publique. O fluxo passa a rodar por evento assinado, por horário ou quando você pedir.',
  },
];

const EXAMPLE_RUNS: { time: string; order: string; route: string; attempts: string; status: RunStatus }[] = [
  { time: '09:14:02', order: 'P-1041, R$ 320', route: 'Pedido normal', attempts: 'Nenhuma chamada', status: 'succeeded' },
  { time: '09:14:09', order: 'P-1042, R$ 780', route: 'Em revisão', attempts: '2 (503, depois 200)', status: 'succeeded' },
  { time: '09:15:31', order: 'P-1043, R$ 780', route: 'Pendência', attempts: '3 (503 em todas)', status: 'completed_with_handling' },
];

const FEATURES: [string, string][] = [
  ['Versões que não mudam sozinhas', 'O rascunho muda à vontade; a versão publicada continua igual. Compare duas execuções ou volte a uma versão anterior.'],
  ['Agenda com fuso horário', 'Escolha dias e horários e veja as próximas cinco datas antes de salvar.'],
  ['Credenciais protegidas', 'Chaves ficam cifradas no servidor. Não aparecem em históricos, exportações ou modelos.'],
  ['Oito modelos prontos', 'Triagem de pedidos, estoque diário, saúde de API, suporte e mais. Cada um vira uma cópia sua, inativa.'],
];

export default function HomePage() {
  return (
    <div className="landing">
      <a className="skip" href="#conteudo">
        Pular para o conteúdo
      </a>
      <header className="site-header">
        <div className="wrap bar">
          <Link className="brand-mark" href="/">
            <Brand />
          </Link>
          <Menu />
          <Link className="btn" href="/login">
            Entrar
          </Link>
        </div>
      </header>

      <main id="conteudo">
        <section className="wrap hero">
          <h1>
            Arraste. Conecte. Automatize.
          </h1>
          <div className="hero-side">
            <p className="lead">Conecte APIs. Automatize tarefas.</p>
            <div className="row">
              <Link className="btn btn-primary" href="/signup">
                Criar meu fluxo
              </Link>
              <a className="btn" href="#como">
                Ver como funciona
              </a>
            </div>
          </div>
          <RouteDemo />
        </section>

        <section className="wrap band" id="como">
          <h2>Do evento ao registro em três passos</h2>
          <ol className="movements">
            {MOVEMENTS.map((movement) => (
              <li key={movement.title}>
                <Station type={movement.type} />
                <h3>{movement.title}</h3>
                <p>{movement.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="wrap band" id="execucoes">
          <h2>Cada execução conta o que aconteceu</h2>
          <p className="intro">
            Entrada, saída, caminho escolhido, tentativas e tempo de cada bloco. Se a API falha por um instante, o FlowForge tenta de novo sem
            criar o mesmo registro duas vezes.
          </p>
          <div className="table-wrap">
            <table className="responsive">
              <caption className="sr-only">Três execuções de exemplo, com dados inventados</caption>
              <thead>
                <tr>
                  <th scope="col">Hora</th>
                  <th scope="col">Pedido</th>
                  <th scope="col">Terminou em</th>
                  <th scope="col">Tentativas na API</th>
                  <th scope="col">Estado</th>
                </tr>
              </thead>
              <tbody>
                {EXAMPLE_RUNS.map((run) => (
                  <tr key={run.time}>
                    <td data-label="Hora">{run.time}</td>
                    <td data-label="Pedido">{run.order}</td>
                    <td data-label="Terminou em">{run.route}</td>
                    <td data-label="Tentativas na API">{run.attempts}</td>
                    <td data-label="Estado">
                      <RunBadge status={run.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">Linhas de exemplo, com dados inventados.</p>
        </section>

        <section className="wrap band" id="recursos">
          <h2>Feito para o fluxo que roda todo dia</h2>
          <dl className="features">
            {FEATURES.map(([title, text]) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="wrap closing">
          <img src="/marca/flowforge-banner-apis.webp" alt="FlowForge. Conecte APIs. Automatize tarefas." width={1448} height={483} loading="lazy" />
          <div className="row">
            <Link className="btn btn-primary" href="/signup">
              Criar conta
            </Link>
            <Link className="btn" href="/login">
              Entrar
            </Link>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="wrap">FlowForge, automações visuais.</div>
      </footer>
    </div>
  );
}
