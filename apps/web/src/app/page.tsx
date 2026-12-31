import Link from 'next/link';
import { Console } from '@/landing/Console';
import { Effects } from '@/landing/Effects';
import { Menu } from '@/landing/Menu';
import { MusicButton } from '@/landing/MusicButton';
import { Sky } from '@/landing/Sky';
import { Stack } from '@/landing/Stack';
import './landing.css';

const WORD_STAGGER_S = 0.14;
const word = (index: number) => ({ className: 'focus-word', style: { animationDelay: `${index * WORD_STAGGER_S}s` } });

export default function HomePage() {
  return (
    <Effects>
      <a className="skip" href="#conteudo">
        Pular para o conteúdo
      </a>
      <header className="site-header" data-header>
        <div className="bar">
          <Link className="brand" href="/">
            <img src="/marca/flowforge-assinatura-clara.png" alt="FlowForge" width={720} height={226} />
          </Link>
          <Menu />
          <div className="header-actions">
            <MusicButton />
            <Link className="btn-launch small-cta" href="/login">
              Entrar
            </Link>
          </div>
          <span className="read-progress" aria-hidden="true" />
        </div>
      </header>

      <main id="conteudo">
        <section className="hero">
          <Sky />
          <div className="horizon" aria-hidden="true" />
          <div className="wrap">
            <h1>
              <span {...word(0)}>Arraste.</span> <span {...word(1)}>Conecte.</span> <span {...word(2)}>
                <mark>Automatize.</mark>
              </span>
            </h1>
            <p className="lead">Conecte APIs. Automatize tarefas.</p>
            <div className="actions">
              <Link className="btn-launch" href="/signup">
                Criar meu fluxo
              </Link>
              <a className="btn-ghost" href="#como">
                Ver como funciona
              </a>
            </div>
          </div>
          <Stack />
        </section>

        <div className="sheet">
          <section className="block" id="como">
            <div className="wrap">
              <h2 data-reveal>Do evento ao registro em três passos</h2>
              <div className="flight" data-flight aria-hidden="true">
                <span className="flight-line" />
                <span className="flight-marker" />
              </div>
              <ol className="grid grid-3">
                <li data-reveal>
                  <div className="card" data-tilt>
                    <span className="number">1</span>
                    <h3>Arraste</h3>
                    <p>Leve para a tela o gatilho, a condição e as ações. Pelo teclado ou pelo toque, também dá para inserir com um clique.</p>
                  </div>
                </li>
                <li data-reveal>
                  <div className="card" data-tilt>
                    <span className="number">2</span>
                    <h3>Conecte</h3>
                    <p>Ligue as saídas Sim, Não, Outra opção e Erro. Uma ligação impossível é recusada com o motivo.</p>
                  </div>
                </li>
                <li data-reveal>
                  <div className="card" data-tilt>
                    <span className="number">3</span>
                    <h3>Automatize</h3>
                    <p>Teste com dados de exemplo e publique. O fluxo passa a rodar por evento assinado, por horário ou quando você pedir.</p>
                  </div>
                </li>
              </ol>
            </div>
          </section>

          <section className="block" id="execucoes">
            <div className="wrap grid split">
              <div data-reveal>
                <h2>Cada execução conta o que aconteceu</h2>
                <p className="intro">
                  Entrada, saída, caminho escolhido, tentativas e tempo de cada bloco. Se a API falha por um instante, o FlowForge tenta de
                  novo sem criar o mesmo registro duas vezes.
                </p>
                <p className="intro small">Exemplo: o caminho do modelo Triagem de pedidos com a API de demonstração local.</p>
              </div>
              <Console />
            </div>
          </section>

          <section className="block" id="recursos">
            <div className="wrap">
              <h2 data-reveal>Feito para o fluxo que roda todo dia</h2>
              <ul className="grid grid-2">
                <li data-reveal>
                  <article className="card" data-glow>
                    <h3>Versões que não mudam sozinhas</h3>
                    <p>O rascunho muda à vontade; a versão publicada continua igual. Compare duas execuções ou volte a uma versão anterior.</p>
                  </article>
                </li>
                <li data-reveal>
                  <article className="card" data-glow>
                    <h3>Agenda com fuso horário</h3>
                    <p>Escolha dias e horários e veja as próximas cinco datas antes de salvar.</p>
                  </article>
                </li>
                <li data-reveal>
                  <article className="card" data-glow>
                    <h3>Credenciais protegidas</h3>
                    <p>Chaves ficam cifradas no servidor. Não aparecem em históricos, exportações ou modelos.</p>
                  </article>
                </li>
                <li data-reveal>
                  <article className="card" data-glow>
                    <h3>Oito modelos prontos</h3>
                    <p>Triagem de pedidos, estoque diário, saúde de API, suporte e mais. Cada um vira uma cópia sua, inativa.</p>
                  </article>
                </li>
              </ul>
            </div>
          </section>

          <div className="wrap">
            <div className="banner" data-reveal>
              <img src="/marca/flowforge-banner-apis.webp" alt="FlowForge. Conecte APIs. Automatize tarefas." width={1448} height={483} loading="lazy" />
              <div className="actions">
                <Link className="btn-launch" href="/signup">
                  Criar conta
                </Link>
                <Link className="btn-ghost" href="/login">
                  Entrar
                </Link>
              </div>
            </div>
          </div>

          <footer className="site-footer">
            <div className="wrap">FlowForge, automações visuais.</div>
          </footer>
        </div>
      </main>
    </Effects>
  );
}
